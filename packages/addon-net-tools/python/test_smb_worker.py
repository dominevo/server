"""The worker against a fake `smbclient` (no smbprotocol needed): the operations, the NT status
mapping, the session rules (signing, encryption, minimum dialect) and that no secret is ever
printed. Run: python -I -m unittest discover -s packages/addon-net-tools/python"""
import hashlib
import io
import json
import ntpath
import stat as stat_mod
import unittest
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

import smb_worker

STATUS = {v: k for k, v in smb_worker.NT_STATUS.items()}
PASSWORD = "s3cret-pw"
ROOT = "\\\\192.0.2.10\\data"


class FakeSmbError(OSError):
    def __init__(self, name: str) -> None:
        super().__init__(name)
        self.ntstatus = STATUS[name]


class SMBAuthenticationError(Exception):
    pass


class Entry:
    def __init__(self, name: str, node: Dict[str, Any]) -> None:
        self.name = name
        self._node = node

    def is_dir(self) -> bool:
        return bool(self._node["dir"])

    def is_file(self) -> bool:
        return not self._node["dir"]

    def is_symlink(self) -> bool:
        return False

    def stat(self) -> Any:
        mode = stat_mod.S_IFDIR if self._node["dir"] else stat_mod.S_IFREG
        return SimpleNamespace(
            st_mode=mode, st_size=len(self._node.get("data", b"")), st_mtime=1700000000.0
        )


class FakeHandle:
    def __init__(self, tree: "FakeClient", path: str, mode: str) -> None:
        self.tree, self.path, self.at = tree, path, 0
        if "x" in mode:
            tree.nodes[path] = {"dir": False, "data": b""}

    def read(self, n: int) -> bytes:
        data = self.tree.nodes[self.path]["data"][self.at : self.at + n]
        self.at += len(data)
        return data

    def seek(self, at: int) -> None:
        self.at = at

    def write(self, chunk: bytes) -> None:
        torn = self.tree.tear_writes.pop(self.path, None) if self.path in self.tree.tear_writes else None
        kept = chunk if torn is None else chunk[:1]
        data = self.tree.nodes[self.path]["data"]
        self.tree.nodes[self.path]["data"] = (
            data[: self.at] + kept + data[self.at + len(kept) :]
        )
        self.at += len(kept)
        if torn is not None:
            if torn > 1:
                self.tree.tear_writes[self.path] = torn - 1
            raise FakeSmbError("SHARING_VIOLATION")

    def truncate(self, size: int) -> None:
        self.tree.nodes[self.path]["data"] = self.tree.nodes[self.path]["data"][:size]

    def flush(self) -> None:
        pass

    def close(self) -> None:
        self.tree.closed += 1


class FakeClient:
    """An in-memory share. Keys are normalised UNC paths."""

    def __init__(self, dialect: int = 0x0311, caps: int = 0x40) -> None:
        self.nodes: Dict[str, Dict[str, Any]] = {ROOT: {"dir": True}}
        self.sessions: List[Dict[str, Any]] = []
        self.calls: List[str] = []
        self.dialect, self.caps, self.closed, self.reset = dialect, caps, 0, 0
        self.fail_session: Optional[Exception] = None
        self.fail_replace: Optional[str] = None
        self.fail_rename: Optional[Exception] = None
        # (path, "r" or "w") the account may not open so.
        self.denied: set = set()
        # How many writes to a path break after one byte.
        self.tear_writes: Dict[str, int] = {}
        # Paths that cannot be removed.
        self.stuck: set = set()
        self.opens: List[Any] = []

    def put(self, path: str, data: bytes = b"", directory: bool = False) -> None:
        self.nodes[ROOT + path.replace("/", "\\")] = {"dir": directory, "data": data}

    def data(self, path: str) -> bytes:
        return bytes(self.nodes[ROOT + path.replace("/", "\\")]["data"])

    def has(self, path: str) -> bool:
        return ROOT + path.replace("/", "\\") in self.nodes

    def register_session(self, server: str, **kwargs: Any) -> Any:
        if self.fail_session is not None:
            raise self.fail_session
        self.sessions.append({"server": server, **kwargs})
        return SimpleNamespace(
            connection=SimpleNamespace(dialect=self.dialect, server_capabilities=self.caps)
        )

    def _node(self, path: str) -> Dict[str, Any]:
        if path not in self.nodes:
            raise FakeSmbError("OBJECT_NAME_NOT_FOUND")
        return self.nodes[path]

    def scandir(self, path: str, **_: Any) -> List[Entry]:
        self.calls.append("scandir " + path)
        self._node(path)
        return [
            Entry(ntpath.basename(p), n) for p, n in self.nodes.items() if ntpath.dirname(p) == path
        ]

    def stat(self, path: str, **_: Any) -> Any:
        node = self._node(path)
        mode = stat_mod.S_IFDIR if node["dir"] else stat_mod.S_IFREG
        return SimpleNamespace(st_mode=mode, st_size=len(node.get("data", b"")), st_mtime=0.0)

    def mkdir(self, path: str, **_: Any) -> None:
        if path in self.nodes:
            raise FakeSmbError("OBJECT_NAME_COLLISION")
        self.nodes[path] = {"dir": True}

    def rename(self, src: str, dst: str, **_: Any) -> None:
        self.calls.append("rename " + src + " " + dst)
        if self.fail_rename is not None:
            raise self.fail_rename
        self._node(src)
        if dst in self.nodes:
            raise FakeSmbError("OBJECT_NAME_COLLISION")
        self.nodes[dst] = self.nodes.pop(src)

    def replace(self, src: str, dst: str, **_: Any) -> None:
        self.calls.append("replace " + src + " " + dst)
        if self.fail_replace is not None:
            raise FakeSmbError(self.fail_replace)
        self._node(src)
        self.nodes[dst] = self.nodes.pop(src)

    def remove(self, path: str, **_: Any) -> None:
        if path in self.stuck:
            raise FakeSmbError("ACCESS_DENIED")
        self.calls.append("remove " + path)
        self._node(path)
        del self.nodes[path]

    def rmdir(self, path: str, **_: Any) -> None:
        self.calls.append("rmdir " + path)
        self._node(path)
        if any(ntpath.dirname(p) == path for p in self.nodes):
            raise FakeSmbError("DIRECTORY_NOT_EMPTY")
        del self.nodes[path]

    def open_file(
        self, path: str, mode: str = "r", share_access: Optional[str] = None, **_: Any
    ) -> FakeHandle:
        self.opens.append((ntpath.basename(path), mode, share_access))
        writes = "+" in mode or "x" in mode
        if (path, "w" if writes else "r") in self.denied:
            raise FakeSmbError("ACCESS_DENIED")
        if "x" in mode and path in self.nodes:
            raise FakeSmbError("OBJECT_NAME_COLLISION")
        if "r" in mode:
            self._node(path)
        return FakeHandle(self, path, mode)

    def reset_connection_cache(self) -> None:
        self.reset += 1


def request(op: str, **extra: Any) -> Dict[str, Any]:
    base: Dict[str, Any] = {
        "op": op,
        "address": "192.0.2.10",
        "port": 445,
        "share": "data",
        "username": "EXAMPLE\\alice",
        "password": PASSWORD,
        "signing": "required",
        "encryption": "if-offered",
        "minDialect": "SMB2",
    }
    base.update(extra)
    return base


def run(client: FakeClient, req: Dict[str, Any], body: bytes = b"") -> Any:
    stdin = io.BytesIO(json.dumps(req).encode() + b"\n" + body)
    stdout, stderr = io.BytesIO(), io.BytesIO()
    code = smb_worker.main(stdin, stdout, stderr, client)
    events = [
        json.loads(line[3:])
        for line in stderr.getvalue().decode().splitlines()
        if line.startswith("@@ ")
    ]
    return SimpleNamespace(
        code=code, out=stdout.getvalue(), err=stderr.getvalue().decode(), events=events
    )


def answer(result: Any) -> Dict[str, Any]:
    return json.loads(result.out.decode().splitlines()[0])


class ShortOps(unittest.TestCase):
    def setUp(self) -> None:
        self.c = FakeClient()
        self.c.put("/docs", directory=True)
        self.c.put("/docs/a.txt", b"hello")

    def test_list_skips_dots_and_names_kinds(self) -> None:
        a = answer(run(self.c, request("list", path="/docs")))
        self.assertTrue(a["ok"])
        self.assertEqual(
            [(e["name"], e["kind"], e["size"]) for e in a["entries"]], [("a.txt", "file", 5)]
        )

    def test_stat_file_and_folder(self) -> None:
        self.assertEqual(
            answer(run(self.c, request("stat", path="/docs/a.txt"))),
            {"ok": True, "name": "a.txt", "size": 5, "modifiedAt": 0, "writable": "unknown"},
        )
        self.assertEqual(answer(run(self.c, request("stat", path="/docs")))["reason"], "not-a-file")

    def test_stat_asks_for_access_only_when_told_and_changes_nothing(self) -> None:
        run(self.c, request("stat", path="/docs/a.txt"))
        self.assertEqual(self.c.opens, [])
        ask = request("stat", path="/docs/a.txt", checkRead=True, checkWrite=True)
        self.assertEqual(answer(run(self.c, ask))["writable"], "yes")
        # Shared with everyone: asking must not lock a file another program is using.
        self.assertEqual([share for _, _, share in self.c.opens], ["rwd", "rwd"])
        self.assertEqual(self.c.data("/docs/a.txt"), b"hello")
        file = ROOT + "\\docs\\a.txt"
        self.c.denied = {(file, "w")}
        self.assertEqual(answer(run(self.c, ask))["writable"], "denied")
        self.c.denied = {(file, "r")}
        self.assertEqual(answer(run(self.c, ask))["reason"], "denied")

    def test_status_mapping(self) -> None:
        self.assertEqual(answer(run(self.c, request("stat", path="/nope")))["reason"], "not-found")
        self.assertEqual(answer(run(self.c, request("mkdir", path="/docs")))["reason"], "exists")
        taken = request("rename", **{"from": "/docs/a.txt", "to": "/docs"})
        self.assertEqual(answer(run(self.c, taken))["reason"], "exists")
        for failure, reason in (
            (SMBAuthenticationError("bad"), "sign-in-failed"),
            (FakeSmbError("LOGON_FAILURE"), "sign-in-failed"),
            (FakeSmbError("ACCESS_DENIED"), "sign-in-failed"),
            (FakeSmbError("BAD_NETWORK_NAME"), "not-found"),
            (ConnectionRefusedError("refused"), "unreachable"),
            (TimeoutError("slow"), "unreachable"),
        ):
            c = FakeClient()
            c.fail_session = failure
            self.assertEqual(answer(run(c, request("probe")))["reason"], reason, repr(failure))

    def test_access_denied_after_sign_in_is_denied_with_the_status_named(self) -> None:
        self.c.fail_replace = "ACCESS_DENIED"
        a = answer(run(self.c, request("replace", **{"from": "/docs/a.txt", "to": "/docs/b.txt"})))
        self.assertEqual((a["reason"], a["status"]), ("denied", "ACCESS_DENIED"))
        self.assertIn("ACCESS_DENIED", a["detail"])

    def test_rename_never_replaces(self) -> None:
        self.c.put("/docs/b.txt", b"keep")
        a = answer(run(self.c, request("rename", **{"from": "/docs/a.txt", "to": "/docs/b.txt"})))
        self.assertEqual(a["reason"], "exists")
        self.assertEqual(self.c.data("/docs/b.txt"), b"keep")

    def test_replace_swaps(self) -> None:
        self.c.put("/docs/b.txt", b"old")
        a = answer(run(self.c, request("replace", **{"from": "/docs/a.txt", "to": "/docs/b.txt"})))
        self.assertTrue(a["ok"])
        self.assertEqual(self.c.data("/docs/b.txt"), b"hello")

    def test_remove_folder_needs_recursive(self) -> None:
        self.assertEqual(answer(run(self.c, request("remove", path="/docs")))["reason"], "failed")
        self.assertTrue(answer(run(self.c, request("remove", path="/docs", recursive=True)))["ok"])
        self.assertFalse(self.c.has("/docs"))

    def test_remove_measures_depth_before_deleting_anything(self) -> None:
        deep = FakeClient()
        path = "/d"
        for _ in range(smb_worker.REMOVE_TREE_MAX_DEPTH + 2):
            deep.put(path, directory=True)
            path += "/d"
        refused = answer(run(deep, request("remove", path="/d", recursive=True)))
        self.assertEqual(refused["reason"], "failed")
        self.assertIn("nothing was deleted", refused["detail"])
        self.assertFalse(any(call.startswith(("remove", "rmdir")) for call in deep.calls))

    def test_exists(self) -> None:
        self.assertTrue(answer(run(self.c, request("exists", path="/docs/a.txt")))["exists"])
        self.assertFalse(answer(run(self.c, request("exists", path="/docs/zz")))["exists"])

    def test_probe_without_share_is_session_setup_only(self) -> None:
        r = run(self.c, request("probe", share=None))
        self.assertTrue(answer(r)["ok"])
        self.assertEqual(self.c.calls, [])

    def test_probe_with_unknown_share_is_not_found(self) -> None:
        self.assertEqual(answer(run(self.c, request("probe", share="missing")))["reason"], "not-found")

    def test_path_cannot_climb_out(self) -> None:
        self.assertEqual(answer(run(self.c, request("list", path="/../etc")))["reason"], "failed")


class SessionRules(unittest.TestCase):
    def test_signing_encryption_and_port_are_passed(self) -> None:
        c = FakeClient(dialect=0x0210, caps=0)
        run(c, request("probe", port=1445, signing="if-offered", encryption="off"))
        self.assertEqual(
            (c.sessions[0]["require_signing"], c.sessions[0]["encrypt"], c.sessions[0]["port"]),
            (False, None, 1445),
        )
        c = FakeClient(dialect=0x0210, caps=0)
        run(c, request("probe", encryption="required"))
        self.assertEqual((c.sessions[0]["require_signing"], c.sessions[0]["encrypt"]), (True, True))

    def test_encryption_if_offered_upgrades_only_when_the_server_offers_it(self) -> None:
        c = FakeClient(dialect=0x0311, caps=0x40)
        run(c, request("probe"))
        self.assertEqual([s.get("encrypt") for s in c.sessions], [None, True])
        c = FakeClient(dialect=0x0210, caps=0x40)
        run(c, request("probe"))
        self.assertEqual(len(c.sessions), 1)

    def test_a_server_below_the_minimum_dialect_is_refused_by_name(self) -> None:
        c = FakeClient(dialect=0x0210)
        a = answer(run(c, request("list", path="/", minDialect="SMB3")))
        self.assertEqual(a["reason"], "failed")
        self.assertIn("SMB 2.1", a["detail"])
        self.assertIn("SMB3", a["detail"])
        self.assertEqual(c.calls, [])
        self.assertTrue(answer(run(FakeClient(dialect=0x0210), request("probe")))["ok"])

    def test_no_password_or_no_user_is_refused_before_any_connection(self) -> None:
        for patch in ({"password": ""}, {"username": ""}, {"password": None}):
            c = FakeClient()
            a = answer(run(c, request("probe", **patch)))
            self.assertEqual(a["reason"], "sign-in-failed")
            self.assertEqual(c.sessions, [])

    def test_the_connection_cache_is_reset_on_every_exit(self) -> None:
        c = FakeClient()
        run(c, request("stat", path="/nope"))
        self.assertEqual(c.reset, 1)

    def test_the_password_is_never_printed(self) -> None:
        c = FakeClient()
        c.fail_session = RuntimeError("login failed for " + PASSWORD)
        r = run(c, request("probe"))
        self.assertNotIn(PASSWORD, r.out.decode())
        self.assertNotIn(PASSWORD, r.err)


class Transfers(unittest.TestCase):
    def test_read_streams_bytes_and_reports_size_first(self) -> None:
        c = FakeClient()
        c.put("/f.bin", b"x" * 10)
        r = run(c, request("read", path="/f.bin"))
        self.assertEqual(r.out, b"x" * 10)
        self.assertEqual(r.events, [{"event": "opened", "size": 10}, {"ok": True, "bytes": 10}])

    def test_read_of_a_range_sends_those_bytes_and_no_more(self) -> None:
        c = FakeClient()
        c.put("/f.bin", b"0123456789")
        r = run(c, request("read", path="/f.bin", start=3, length=4))
        self.assertEqual(r.out, b"3456")
        self.assertEqual(r.events, [{"event": "opened", "size": 10}, {"ok": True, "bytes": 4}])
        self.assertEqual(run(c, request("read", path="/f.bin", start=8, length=4)).out, b"89")
        # A log is read while its program writes it.
        self.assertEqual(c.opens[0], ("f.bin", "rb", "rwd"))

    def test_read_of_a_missing_file_opens_nothing(self) -> None:
        r = run(FakeClient(), request("read", path="/nope"))
        self.assertEqual((r.out, r.events[0]["reason"], r.code), (b"", "not-found", 1))

    def test_write_create_fills_the_part_and_leaves_the_target_alone(self) -> None:
        c = FakeClient()
        r = run(c, request("write", path="/f.bin.part", target="/f.bin", mode="create"), b"abc")
        self.assertEqual(r.events, [{"event": "opened"}, {"ok": True, "bytes": 3}])
        self.assertEqual(c.data("/f.bin.part"), b"abc")
        self.assertFalse(c.has("/f.bin"))

    def test_write_create_refuses_a_taken_name_before_opening(self) -> None:
        c = FakeClient()
        c.put("/f.bin", b"mine")
        r = run(c, request("write", path="/f.bin.part", target="/f.bin", mode="create"), b"abc")
        self.assertEqual((r.events[0]["reason"], len(r.events)), ("exists", 1))
        self.assertFalse(c.has("/f.bin.part"))

    def test_write_never_deletes_a_part_this_run_did_not_create(self) -> None:
        for mode in ("create", "replace"):
            c = FakeClient()
            c.put("/f.bin", b"old")
            c.put("/f.bin.part", b"a real user file")
            r = run(c, request("write", path="/f.bin.part", target="/f.bin", mode=mode), b"new")
            self.assertEqual((r.events[0]["reason"], len(r.events)), ("exists", 1))
            self.assertEqual(c.data("/f.bin.part"), b"a real user file")
            self.assertEqual(c.data("/f.bin"), b"old")

    def test_write_replace_refuses_a_folder(self) -> None:
        c = FakeClient()
        c.put("/f.bin", directory=True)
        r = run(c, request("write", path="/f.bin.part", target="/f.bin", mode="replace"), b"new")
        self.assertIn("is a folder", r.events[0]["detail"])


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Saves(unittest.TestCase):
    FILE = ROOT + "\\a.txt"

    def setUp(self) -> None:
        self.c = FakeClient()
        self.c.put("/a.txt", b"old text")

    def save(self, body: bytes, expect: Optional[bytes], sent: Optional[bytes] = None) -> Any:
        req = request(
            "save",
            path="/a.txt",
            part="/a.txt.0f.part",
            bytes=len(body),
            expectSha256=None if expect is None else sha(expect),
            maxBytes=64,
        )
        result = run(self.c, req, body if sent is None else sent)
        self.stages = [e["event"] for e in result.events]
        return answer(result)

    def test_the_stages_are_told_before_each_step(self) -> None:
        self.save(b"new", b"something else")
        self.assertEqual(self.stages, [])
        self.save(b"new", b"old text")
        self.assertEqual(self.stages, ["staging", "staged", "written", "placed"])
        del self.c.nodes[self.FILE]
        self.save(b"new", None)
        self.assertEqual(self.stages, ["staging", "staged", "placed"])

    def test_a_copy_that_cannot_be_removed_is_named(self) -> None:
        part = ROOT + "\\a.txt.0f.part"
        self.c.tear_writes = {part: 1}
        self.c.stuck = {part}
        a = self.save(b"new", b"old text")
        self.assertIn("a temporary copy is left at /a.txt.0f.part", a["detail"])
        self.assertEqual(self.stages, ["staging", "staging"])
        self.assertEqual(self.c.data("/a.txt"), b"old text")

    def test_a_saved_text_whose_copy_stays_is_written_and_names_it(self) -> None:
        self.c.stuck = {ROOT + "\\a.txt.0f.part"}
        a = self.save(b"new", b"old text")
        self.assertEqual((a["outcome"], a["leftover"]), ("saved", "/a.txt.0f.part"))
        self.assertEqual(self.stages, ["staging", "staged", "written"])

    def test_a_rename_the_server_refuses_is_a_known_refusal(self) -> None:
        del self.c.nodes[self.FILE]
        self.c.fail_rename = FakeSmbError("ACCESS_DENIED")
        a = self.save(b"new", None)
        self.assertEqual((a["reason"], self.stages[-1]), ("denied", "clear"))
        self.assertFalse(self.c.has("/a.txt.0f.part"))
        self.c.stuck = {ROOT + "\\a.txt.0f.part"}
        a = self.save(b"new", None)
        self.assertEqual((a["reason"], self.stages[-1]), ("denied", "staging"))
        self.assertIn("a temporary copy is left at /a.txt.0f.part", a["detail"])

    def test_a_rename_nobody_answered_may_have_happened(self) -> None:
        del self.c.nodes[self.FILE]
        self.c.fail_rename = ConnectionError("lost")
        self.c.stuck = {ROOT + "\\a.txt.0f.part"}
        a = self.save(b"new", None)
        self.assertEqual((a["reason"], self.stages[-1]), ("unreachable", "staged"))
        self.assertIn("the new file may be there", a["detail"])

    def test_replace_writes_inside_the_file_nobody_else_can_open(self) -> None:
        a = self.save(b"new", b"old text")
        self.assertEqual((a["outcome"], a["sha256"], a["created"]), ("saved", sha(b"new"), False))
        self.assertEqual(self.c.data("/a.txt"), b"new")
        self.assertFalse(self.c.has("/a.txt.0f.part"))
        # Never renamed over: that would lose the owner, the access list and a server-side link.
        self.assertFalse(any(call.startswith(("rename", "replace")) for call in self.c.calls))
        self.assertIn(("a.txt", "r+b", None), self.c.opens)

    def test_a_changed_file_is_left_alone_and_named(self) -> None:
        a = self.save(b"new", b"something else")
        self.assertEqual(
            (a["outcome"], a["current"]),
            ("changed", {"sha256": sha(b"old text"), "size": 8, "modifiedAt": 0}),
        )
        self.assertEqual(self.c.data("/a.txt"), b"old text")
        self.assertFalse(self.c.has("/a.txt.0f.part"))

    def test_the_same_save_again_is_saved(self) -> None:
        self.assertEqual(self.save(b"old text", b"older")["outcome"], "saved")

    def test_a_deleted_file_and_one_over_the_limit_are_changed(self) -> None:
        self.c.put("/a.txt", b"x" * 65)
        current = self.save(b"new", b"old text")["current"]
        self.assertEqual((current["sha256"], current["size"]), (None, 65))
        del self.c.nodes[self.FILE]
        self.assertEqual(
            (self.save(b"new", b"old text")["outcome"], self.c.has("/a.txt")), ("changed", False)
        )

    def test_create_never_overwrites(self) -> None:
        self.assertEqual(self.save(b"new", None)["reason"], "exists")
        self.assertEqual(self.c.data("/a.txt"), b"old text")
        del self.c.nodes[self.FILE]
        self.assertEqual(self.save(b"new", None)["created"], True)
        self.assertEqual(self.c.data("/a.txt"), b"new")

    def test_a_text_that_did_not_arrive_whole_writes_nothing(self) -> None:
        a = self.save(b"new text", b"old text", sent=b"new")
        self.assertEqual((a["reason"], self.c.opens), ("failed", []))
        self.assertEqual(self.c.data("/a.txt"), b"old text")

    def test_an_account_that_may_not_write_is_denied(self) -> None:
        self.c.denied = {(self.FILE, "w")}
        self.assertEqual(self.save(b"new", b"old text")["reason"], "denied")

    def test_a_write_that_breaks_puts_the_old_text_back(self) -> None:
        self.c.tear_writes = {self.FILE: 1}
        self.assertEqual(self.save(b"new", b"old text")["reason"], "failed")
        self.assertEqual(self.c.data("/a.txt"), b"old text")
        self.assertFalse(self.c.has("/a.txt.0f.part"))
        self.assertEqual(self.stages[-1], "clear")

    def test_when_the_old_text_cannot_be_put_back_the_new_one_is_kept_and_named(self) -> None:
        self.c.tear_writes = {self.FILE: 2}
        a = self.save(b"new", b"old text")
        self.assertIn("/a.txt.0f.part", a["detail"])
        self.assertEqual(self.c.data("/a.txt.0f.part"), b"new")
        # The file may be cut, and the node must know it.
        self.assertEqual(self.stages[-1], "staged")


if __name__ == "__main__":
    unittest.main()
