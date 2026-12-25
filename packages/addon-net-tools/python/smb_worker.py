"""One SMB operation per process, for the Net tools addon.

The first stdin line is a JSON request that carries the sign-in; nothing secret is ever in argv
or in the environment, and nothing secret is ever printed. Short operations answer ONE JSON line
on stdout. Transfers (`read`, `write`) move raw bytes on stdout / stdin and report on stderr in
lines that start with `@@ ` (the file is open, then the outcome); any other stderr text is a
diagnostic the node scrubs before it logs it.

Built on smbprotocol's `smbclient` API (blocking calls, no asyncio: the same code runs on Windows
where binary stdio must be used through `sys.stdin.buffer` / `sys.stdout.buffer`).
"""
import hashlib
import json
import socket
import stat as stat_mod
import sys
from typing import Any, BinaryIO, Dict, List, Optional

CHUNK = 1024 * 1024
HEADER_MAX = 64 * 1024
# Mirrors REMOVE_TREE_MAX_DEPTH in sftp.ts: a deeper tree is refused before anything is deleted.
REMOVE_TREE_MAX_DEPTH = 64

DIALECT_SMB2_0_2 = 0x0202
DIALECT_SMB3_0_0 = 0x0300
CAP_ENCRYPTION = 0x00000040

NT_STATUS: Dict[int, str] = {
    0xC000006D: "LOGON_FAILURE",
    0xC000006E: "ACCOUNT_RESTRICTION",
    0xC0000071: "PASSWORD_EXPIRED",
    0xC0000072: "ACCOUNT_DISABLED",
    0xC0000234: "ACCOUNT_LOCKED_OUT",
    0xC0000022: "ACCESS_DENIED",
    0xC0000034: "OBJECT_NAME_NOT_FOUND",
    0xC000003A: "OBJECT_PATH_NOT_FOUND",
    0xC00000CC: "BAD_NETWORK_NAME",
    0xC0000035: "OBJECT_NAME_COLLISION",
    0xC00000BA: "FILE_IS_A_DIRECTORY",
    0xC0000103: "NOT_A_DIRECTORY",
    0xC0000043: "SHARING_VIOLATION",
    0xC0000101: "DIRECTORY_NOT_EMPTY",
}
SIGN_IN_STATUSES = {
    "LOGON_FAILURE",
    "ACCOUNT_RESTRICTION",
    "PASSWORD_EXPIRED",
    "ACCOUNT_DISABLED",
    "ACCOUNT_LOCKED_OUT",
}
NOT_FOUND_STATUSES = {"OBJECT_NAME_NOT_FOUND", "OBJECT_PATH_NOT_FOUND", "BAD_NETWORK_NAME"}


class Refusal(Exception):
    """An answer, not a crash: `reason` is one of the node's refusal reasons."""

    def __init__(self, reason: str, detail: str, status: Optional[str] = None) -> None:
        super().__init__(detail)
        self.reason = reason
        self.detail = detail
        self.status = status


def status_name(exc: BaseException) -> Optional[str]:
    code = getattr(exc, "ntstatus", None)
    if code is None:
        return None
    return NT_STATUS.get(code, "0x%08X" % code)


def classify(exc: BaseException, phase: str) -> Refusal:
    """Turn what smbprotocol raised into the refusal vocabulary, naming the NT status."""
    if isinstance(exc, Refusal):
        return exc
    name = status_name(exc)
    kind = type(exc).__name__
    if (
        kind == "SMBAuthenticationError"
        or name in SIGN_IN_STATUSES
        or (phase == "session" and name == "ACCESS_DENIED")
    ):
        return Refusal("sign-in-failed", "the server refused the sign-in (%s)" % (name or kind), name)
    if name == "ACCESS_DENIED":
        return Refusal("denied", "the server refused this account access (%s)" % name, name)
    if name in NOT_FOUND_STATUSES:
        return Refusal("not-found", "no such file or folder", name)
    if name == "OBJECT_NAME_COLLISION":
        return Refusal("exists", "that name is already taken", name)
    if name == "FILE_IS_A_DIRECTORY":
        return Refusal("not-a-file", "not a regular file", name)
    if name is None and (
        isinstance(exc, (TimeoutError, ConnectionError, socket.gaierror, socket.timeout, OSError))
        or kind in ("SMBConnectionClosed", "SMBResponseException")
    ):
        return Refusal("unreachable", "%s: %s" % (kind, exc), None)
    return Refusal("failed", "%s: %s" % (name or kind, exc), name)


def unc(address: str, share: str, path: str) -> str:
    parts: List[str] = []
    for part in path.replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise Refusal("failed", "a path may not climb out of the share")
        parts.append(part)
    return "\\\\" + address + "\\" + share + ("\\" + "\\".join(parts) if parts else "")


class Session:
    """The connection facts every operation of one process shares."""

    def __init__(self, smbclient: Any, req: Dict[str, Any]) -> None:
        self.smbclient = smbclient
        self.address: str = req["address"]
        self.port: int = int(req["port"])
        self.share: Optional[str] = req.get("share")

    def path(self, path: str) -> str:
        if self.share is None:
            raise Refusal("failed", "this operation needs a share")
        return unc(self.address, self.share, path)

    def opts(self) -> Dict[str, Any]:
        return {"port": self.port}


def open_session(smbclient: Any, req: Dict[str, Any]) -> Session:
    username = req.get("username") or ""
    password = req.get("password") or ""
    if username == "" or password == "":
        # Guest and anonymous access are never offered.
        raise Refusal("sign-in-failed", "SMB needs a user name and a password")
    signing = req.get("signing", "required")
    encryption = req.get("encryption", "if-offered")
    min_dialect = DIALECT_SMB3_0_0 if req.get("minDialect") == "SMB3" else DIALECT_SMB2_0_2
    port = int(req["port"])
    try:
        session = smbclient.register_session(
            req["address"],
            username=username,
            password=password,
            port=port,
            encrypt=True if encryption == "required" else None,
            connection_timeout=20,
            require_signing=signing == "required",
        )
    except Refusal:
        raise
    except BaseException as exc:  # noqa: BLE001 - classified, never swallowed
        raise classify(exc, "session")
    connection = getattr(session, "connection", None)
    dialect = getattr(connection, "dialect", None)
    if dialect is not None and dialect < min_dialect:
        raise Refusal(
            "failed",
            "the server negotiated %s, below the required minimum %s"
            % (dialect_label(dialect), req.get("minDialect", "SMB2")),
            "DIALECT_BELOW_MINIMUM",
        )
    capabilities = getattr(connection, "server_capabilities", 0) or 0
    if (
        encryption == "if-offered"
        and dialect is not None
        and dialect >= DIALECT_SMB3_0_0
        and capabilities & CAP_ENCRYPTION
    ):
        try:
            smbclient.register_session(req["address"], port=port, encrypt=True)
        except BaseException as exc:  # noqa: BLE001
            raise classify(exc, "session")
    return Session(smbclient, req)


def dialect_label(dialect: int) -> str:
    return {
        0x0202: "SMB 2.0.2",
        0x0210: "SMB 2.1",
        0x0300: "SMB 3.0",
        0x0302: "SMB 3.0.2",
        0x0311: "SMB 3.1.1",
    }.get(dialect, "dialect 0x%04X" % dialect)


def entry_kind(entry: Any) -> str:
    try:
        if entry.is_symlink():
            return "link"
        if entry.is_dir():
            return "folder"
        if entry.is_file():
            return "file"
    except BaseException:  # noqa: BLE001 - an entry that cannot say is "other"
        pass
    return "other"


def op_list(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    entries: List[Dict[str, Any]] = []
    for entry in s.smbclient.scandir(s.path(req["path"]), **s.opts()):
        if entry.name in (".", ".."):
            continue
        size: Optional[int] = None
        modified: Optional[int] = None
        try:
            info = entry.stat()
            size = int(info.st_size)
            modified = int(info.st_mtime * 1000)
        except BaseException:  # noqa: BLE001 - null means "the server did not say"
            pass
        entries.append(
            {
                "name": entry.name,
                "kind": entry_kind(entry),
                "size": size,
                "modifiedAt": modified,
                "permissions": None,
            }
        )
    return {"entries": entries}


def op_stat(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    info = s.smbclient.stat(s.path(req["path"]), **s.opts())
    if stat_mod.S_ISDIR(info.st_mode):
        raise Refusal("not-a-file", "not a regular file", "FILE_IS_A_DIRECTORY")
    path = s.path(req["path"])
    if req.get("checkRead") is True:
        s.smbclient.open_file(path, mode="rb", share_access="rwd", **s.opts()).close()
    writable = "unknown"
    if req.get("checkWrite") is True:
        try:
            s.smbclient.open_file(path, mode="r+b", share_access="rwd", **s.opts()).close()
            writable = "yes"
        except Exception as exc:  # noqa: BLE001 - only a refusal of access says "no"
            writable = "denied" if classify(exc, "op").reason == "denied" else "unknown"
    name = [p for p in req["path"].replace("\\", "/").split("/") if p][-1:] or [""]
    return {
        "name": name[0],
        "size": int(info.st_size),
        "modifiedAt": int(info.st_mtime * 1000),
        "writable": writable,
    }


def exists(s: Session, path: str) -> bool:
    try:
        s.smbclient.stat(path, **s.opts())
        return True
    except BaseException as exc:  # noqa: BLE001
        refusal = classify(exc, "op")
        if refusal.reason == "not-found":
            return False
        raise refusal


def is_dir(s: Session, path: str) -> bool:
    return bool(stat_mod.S_ISDIR(s.smbclient.stat(path, **s.opts()).st_mode))


def op_exists(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    return {"exists": exists(s, s.path(req["path"]))}


def op_mkdir(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    s.smbclient.mkdir(s.path(req["path"]), **s.opts())
    return {}


def op_rename(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    # `rename` never replaces: a taken name is OBJECT_NAME_COLLISION.
    s.smbclient.rename(s.path(req["from"]), s.path(req["to"]), **s.opts())
    return {}


def op_replace(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    # SET_INFO with ReplaceIfExists: atomic on the server.
    s.smbclient.replace(s.path(req["from"]), s.path(req["to"]), **s.opts())
    return {}


def check_depth(s: Session, path: str, depth: int) -> None:
    if depth > REMOVE_TREE_MAX_DEPTH:
        raise Refusal(
            "failed",
            "%s is nested deeper than %d folders; nothing was deleted"
            % (path.rsplit("\\", 1)[-1], REMOVE_TREE_MAX_DEPTH),
        )
    for entry in s.smbclient.scandir(path, **s.opts()):
        if entry.name in (".", ".."):
            continue
        if entry.is_dir() and not entry.is_symlink():
            check_depth(s, path + "\\" + entry.name, depth + 1)


def remove_tree(s: Session, path: str) -> None:
    for entry in list(s.smbclient.scandir(path, **s.opts())):
        if entry.name in (".", ".."):
            continue
        child = path + "\\" + entry.name
        if entry.is_dir() and not entry.is_symlink():
            remove_tree(s, child)
        else:
            s.smbclient.remove(child, **s.opts())
    s.smbclient.rmdir(path, **s.opts())


def op_remove(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    path = s.path(req["path"])
    directory = is_dir(s, path)
    if not directory:
        s.smbclient.remove(path, **s.opts())
    elif req.get("recursive") is True:
        check_depth(s, path, 0)
        remove_tree(s, path)
    else:
        s.smbclient.rmdir(path, **s.opts())
    return {}


def op_probe(s: Session, req: Dict[str, Any]) -> Dict[str, Any]:
    # Session setup already happened; with a share, tree-connect it by looking at its root.
    if s.share is not None:
        s.smbclient.stat(s.path(""), **s.opts())
    return {}


def drop(s: Session, path: str) -> bool:
    try:
        s.smbclient.remove(path, **s.opts())
        return True
    except Exception:  # noqa: BLE001 - the caller names what is left
        return False


def saved(s: Session, path: str, body: bytes, created: bool, leftover: Optional[str]) -> Dict[str, Any]:
    modified: Optional[int] = None
    try:
        modified = int(s.smbclient.stat(path, **s.opts()).st_mtime * 1000)
    except Exception:  # noqa: BLE001 - null means "the server did not say"
        pass
    return {
        "outcome": "saved",
        "sha256": hashlib.sha256(body).hexdigest(),
        "size": len(body),
        "modifiedAt": modified,
        "created": created,
        "leftover": leftover,
    }


def overwrite(handle: Any, body: bytes) -> None:
    handle.seek(0)
    handle.write(body)
    handle.truncate(len(body))
    handle.flush()


def op_save(s: Session, req: Dict[str, Any], stdin: BinaryIO, stderr: BinaryIO) -> Dict[str, Any]:
    # The stages are told as they pass, because a worker that is killed names nothing: "staging", a
    # temporary copy may exist and the file is untouched; "staged", that copy is whole and the file may be
    # changing; "clear", neither; "written", the file is whole and the copy may still exist; "placed", the
    # file is whole and the copy is gone. A failure that leaves as an answer closes with the stage that is true.
    def tell(stage: str) -> None:
        event(stderr, {"event": stage})

    def undone(failure: Refusal) -> Refusal:
        """The file is as it was: remove our copy, or name it."""
        if drop(s, part):
            tell("clear")
            return failure
        tell("staging")
        return Refusal(
            failure.reason,
            "%s; a temporary copy is left at %s" % (failure.detail, req["part"]),
            failure.status,
        )

    def write_part() -> None:
        tell("staging")
        try:
            handle = s.smbclient.open_file(part, mode="xb", **s.opts())
        except Exception:
            tell("clear")
            raise
        try:
            try:
                handle.write(body)
            finally:
                handle.close()
        except Exception as exc:  # noqa: BLE001
            raise undone(classify(exc, "op"))
        tell("staged")

    body = stdin.read(int(req["bytes"]) + 1)
    if len(body) != int(req["bytes"]):
        raise Refusal("failed", "the text did not arrive whole; nothing was written")
    path, part = s.path(req["path"]), s.path(req["part"])
    expected = req.get("expectSha256")
    if expected is None:
        if exists(s, path):
            raise Refusal("exists", "%s already exists" % req["path"].rsplit("/", 1)[-1])
        write_part()
        try:
            s.smbclient.rename(part, path, **s.opts())
        except Exception as exc:  # noqa: BLE001
            failure = classify(exc, "op")
            if failure.status is not None:
                # The server answered no.
                raise undone(failure)
            if drop(s, part):
                tell("clear")
                raise failure
            # No answer, and the copy is gone or out of reach: the rename may have happened, still "staged".
            raise Refusal(
                failure.reason,
                "%s; the new file may be there, or its text at %s" % (failure.detail, req["part"]),
                failure.status,
            )
        tell("placed")
        return saved(s, path, body, True, None)
    limit = int(req["maxBytes"])
    try:
        info = s.smbclient.stat(path, **s.opts())
        if stat_mod.S_ISDIR(info.st_mode):
            raise Refusal("not-a-file", "not a regular file", "FILE_IS_A_DIRECTORY")
        # No share access: until it is closed nobody else can open the file, so nothing can change
        # between the check and the write.
        handle = s.smbclient.open_file(path, mode="r+b", **s.opts())
    except Exception as exc:  # noqa: BLE001
        if classify(exc, "op").reason == "not-found":
            return {"outcome": "changed", "current": None}
        raise
    leftover: Optional[str] = None
    try:
        original = handle.read(limit + 1)
        digest = hashlib.sha256(original).hexdigest()
        if len(original) > limit or (
            digest != expected and digest != hashlib.sha256(body).hexdigest()
        ):
            large = len(original) > limit
            return {
                "outcome": "changed",
                "current": {
                    "sha256": None if large else digest,
                    "size": max(int(info.st_size), limit + 1) if large else len(original),
                    "modifiedAt": int(info.st_mtime * 1000),
                },
            }
        if original != body:
            # The new text is whole on the server before one byte of the file changes.
            write_part()
            try:
                overwrite(handle, body)
            except Exception as exc:  # noqa: BLE001
                failure = classify(exc, "op")
                try:
                    overwrite(handle, original)
                except Exception:  # noqa: BLE001
                    raise Refusal(
                        failure.reason,
                        "%s; the file may be cut, the whole new text is at %s"
                        % (failure.detail, req["part"]),
                        failure.status,
                    )
                raise undone(failure)
            tell("written")
            if drop(s, part):
                tell("placed")
            else:
                leftover = req["part"]
    finally:
        try:
            handle.close()
        except Exception:  # noqa: BLE001 - every byte was already flushed, or the failure is on its way
            pass
    return saved(s, path, body, False, leftover)


SHORT_OPS = {
    "list": op_list,
    "stat": op_stat,
    "exists": op_exists,
    "mkdir": op_mkdir,
    "rename": op_rename,
    "replace": op_replace,
    "remove": op_remove,
    "probe": op_probe,
}


def event(stderr: BinaryIO, body: Dict[str, Any]) -> None:
    stderr.write(("@@ " + json.dumps(body) + "\n").encode("utf-8"))
    stderr.flush()


def refusal_body(refusal: Refusal) -> Dict[str, Any]:
    body: Dict[str, Any] = {"ok": False, "reason": refusal.reason, "detail": refusal.detail}
    if refusal.status is not None:
        body["status"] = refusal.status
    return body


def op_read(s: Session, req: Dict[str, Any], stdout: BinaryIO, stderr: BinaryIO) -> None:
    path = s.path(req["path"])
    info = s.smbclient.stat(path, **s.opts())
    if stat_mod.S_ISDIR(info.st_mode):
        raise Refusal("not-a-file", "not a regular file", "FILE_IS_A_DIRECTORY")
    # Others may go on using the file: a log is read while its program writes it.
    handle = s.smbclient.open_file(path, mode="rb", share_access="rwd", **s.opts())
    try:
        event(stderr, {"event": "opened", "size": int(info.st_size)})
        left: Optional[int] = req.get("length")
        if req.get("start"):
            handle.seek(int(req["start"]))
        sent = 0
        while left is None or sent < left:
            chunk = handle.read(CHUNK if left is None else min(CHUNK, left - sent))
            if not chunk:
                break
            stdout.write(chunk)
            stdout.flush()
            sent += len(chunk)
    finally:
        handle.close()
    event(stderr, {"ok": True, "bytes": sent})


def op_write(s: Session, req: Dict[str, Any], stdin: BinaryIO, stderr: BinaryIO) -> None:
    target = s.path(req["target"])
    part = s.path(req["path"])
    present = exists(s, target)
    if req.get("mode") == "create" and present:
        raise Refusal("exists", "%s already exists" % req["target"].rsplit("/", 1)[-1])
    if present and is_dir(s, target):
        raise Refusal("failed", "%s is a folder" % req["target"].rsplit("/", 1)[-1])
    # A `.part` already there is not ours: never delete a file this run did not create.
    if exists(s, part):
        raise Refusal("exists", "%s already exists" % req["path"].rsplit("/", 1)[-1])
    handle = s.smbclient.open_file(part, mode="xb", **s.opts())
    event(stderr, {"event": "opened"})
    written = 0
    try:
        while True:
            chunk = stdin.read(CHUNK)
            if not chunk:
                break
            handle.write(chunk)
            written += len(chunk)
    finally:
        handle.close()
    event(stderr, {"ok": True, "bytes": written})


def scrub(text: str, secret: str) -> str:
    return text.replace(secret, "***") if secret else text


def main(
    stdin: Optional[BinaryIO] = None,
    stdout: Optional[BinaryIO] = None,
    stderr: Optional[BinaryIO] = None,
    smbclient: Any = None,
) -> int:
    stdin = stdin if stdin is not None else sys.stdin.buffer
    stdout = stdout if stdout is not None else sys.stdout.buffer
    stderr = stderr if stderr is not None else sys.stderr.buffer
    line = stdin.readline(HEADER_MAX)
    try:
        req = json.loads(line.decode("utf-8"))
        op = req["op"]
    except (ValueError, KeyError, UnicodeDecodeError):
        stderr.write(b"the request line is not valid\n")
        return 2
    secret = str(req.get("password") or "")
    transfer = op in ("read", "write")
    if smbclient is None:
        try:
            import smbclient as real_smbclient  # imported late: a missing library is an answer, not a crash
        except Exception as exc:  # noqa: BLE001 - the library is absent or broken
            body = refusal_body(
                Refusal("failed", "the SMB client library does not import: %s" % exc, "WORKER_IMPORT")
            )
            if transfer:
                event(stderr, body)
            else:
                stdout.write((json.dumps(body) + "\n").encode("utf-8"))
                stdout.flush()
            return 1 if transfer else 0

        smbclient = real_smbclient
    try:
        session = open_session(smbclient, req)
        if op == "read":
            op_read(session, req, stdout, stderr)
        elif op == "write":
            op_write(session, req, stdin, stderr)
        elif op == "save" or op in SHORT_OPS:
            body = {"ok": True}
            body.update(
                op_save(session, req, stdin, stderr) if op == "save" else SHORT_OPS[op](session, req)
            )
            stdout.write((json.dumps(body) + "\n").encode("utf-8"))
            stdout.flush()
        else:
            raise Refusal("failed", "unknown operation %s" % op)
        return 0
    except Exception as exc:  # noqa: BLE001 - every failure leaves as an answer
        refusal = classify(exc, "op")
        body = refusal_body(refusal)
        body["detail"] = scrub(str(body["detail"]), secret)
        if transfer:
            event(stderr, body)
        else:
            stdout.write((json.dumps(body) + "\n").encode("utf-8"))
            stdout.flush()
        return 1 if transfer else 0
    finally:
        reset = getattr(smbclient, "reset_connection_cache", None)
        if callable(reset):
            try:
                reset()
            except BaseException:  # noqa: BLE001 - hanging up is best effort
                pass


if __name__ == "__main__":
    sys.exit(main())
