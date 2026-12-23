"""One POST per speak or announce, under our control.

alexapy 1.29.20 gets in the way of knowing what happened to a speech call:

* `_request` retries by itself (backoff, 90 s, 10 tries) on a 429 AND on any ClientConnectionError,
  including a disconnection AFTER the request left: the library alone may speak twice.
* `_process_response` turns any status >= 400 other than 401/429 into `None`, and `run_behavior`
  ignores what `_post_request` returns: a refused call ends as a success.
* `_catch_all_exceptions` wraps connection errors as AlexapyConnectionError `from` the original.

`SingleShotPost` is mixed into the API class the utter path uses. It makes ONE attempt through the
undecorated `_request`, turns a refusal into `SpeakRefused`, and retries by itself, inside the
remaining shared deadline, only where nothing was said: on a 429 and on a connect that never
completed. Everything else leaves as it is, for one classification that looks through `__cause__`.
"""

from __future__ import annotations

import asyncio
import contextvars

# The loop time at which the whole request must be over; set by the caller before it starts the call.
UTTER_DEADLINE_AT: contextvars.ContextVar[float | None] = contextvars.ContextVar(
    "utter_deadline_at", default=None
)

RETRY_PAUSE_FIRST_S = 0.5
RETRY_PAUSE_FACTOR = 2.0

# Failures where the request never completed its connection: nothing was said (names along the MRO).
CONNECT_NEVER_COMPLETED = frozenset(
    {"ClientConnectorError", "ConnectionTimeoutError", "ConnectionRefusedError", "gaierror"}
)


def names_of(err: BaseException) -> set[str]:
    return {kind.__name__ for kind in type(err).__mro__}


class SpeakRefused(Exception):
    """Amazon answered the speech POST with an error status: nothing was said."""

    def __init__(self, status: int) -> None:
        super().__init__(f"amazon refused the call with status {status}")
        self.status = status


class SingleShotPost:
    """Mixin for an AlexaAPI subclass (placed BEFORE it in the bases)."""

    @classmethod
    async def _process_response(cls, response, login):  # type: ignore[no-untyped-def]
        answer = await super()._process_response(response, login)  # type: ignore[misc]
        if answer is None:
            raise SpeakRefused(int(response.status))
        return answer

    async def _post_request(self, uri, data=None, query=None):  # type: ignore[no-untyped-def]
        single = getattr(type(self)._request, "__wrapped__", None)  # type: ignore[attr-defined]
        if single is None:
            # A newer library without the undecorated function: the library's own attempts, and the
            # failure is classified as unknown by the caller.
            return await super()._post_request(uri, data, query)  # type: ignore[misc]
        loop = asyncio.get_running_loop()
        deadline_at = UTTER_DEADLINE_AT.get()
        pause = RETRY_PAUSE_FIRST_S
        while True:
            try:
                return await single(self, "post", uri, data, query)
            except Exception as err:  # noqa: BLE001 — only the two safe cases are retried
                names = names_of(err)
                safe = "AlexapyTooManyRequestsError" in names or bool(names & CONNECT_NEVER_COMPLETED)
                if not safe:
                    raise
                if deadline_at is None or loop.time() + pause >= deadline_at:
                    raise
                await asyncio.sleep(pause)
                pause *= RETRY_PAUSE_FACTOR
