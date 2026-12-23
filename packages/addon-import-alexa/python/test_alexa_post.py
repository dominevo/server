"""The speech POST against fakes that copy alexapy 1.29.20 (read from its source, not imported).

Copied behaviour, by file and line of the 1.29.20 sdist:
* alexaapi.py `_process_response` (~229): 401 raises AlexapyLoginError, 429 AlexapyTooManyRequestsError,
  any other status >= 400 RETURNS None.
* alexaapi.py `_request` (~255): backoff on AlexapyTooManyRequestsError, AlexapyConnectionError and
  ClientConnectionError (a disconnection after the request left is one), max 10 tries.
* alexaapi.py `run_behavior` (~557-646): ignores what `_post_request` returns.
* helpers.py `_catch_all_exceptions` (138): ClientConnectionError -> `raise AlexapyConnectionError from ex`;
  JSON/ContentType errors -> `raise AlexapyLoginError from ex`.
"""

from __future__ import annotations

import asyncio
import functools
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import alexa_post
from alexa_gateway import _utter_api
from alexa_protocol import Session
from test_alexa_protocol import FakeGateway


class AlexapyConnectionError(Exception): ...
class AlexapyLoginError(Exception): ...
class AlexapyTooManyRequestsError(Exception): ...
class ClientConnectionError(Exception): ...
class ClientConnectorError(ClientConnectionError): ...
class ServerDisconnectedError(ClientConnectionError): ...
class JSONDecodeError(Exception): ...


class Response:
    def __init__(self, status: int) -> None:
        self.status = status
        self.reason = str(status)


def backoff_like(tries: int):
    def decorate(func):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            for attempt in range(tries):
                try:
                    return await func(*args, **kwargs)
                except (AlexapyTooManyRequestsError, AlexapyConnectionError, ClientConnectionError):
                    if attempt == tries - 1:
                        raise

        return wrapper

    return decorate


def catch_all(func):
    @functools.wraps(func)
    async def wrapper(*args, **kwargs):
        try:
            return await func(*args, **kwargs)
        except ClientConnectionError as ex:
            raise AlexapyConnectionError from ex
        except JSONDecodeError as ex:
            raise AlexapyLoginError from ex

    return wrapper


class Script:
    """What the network does on each attempt: an exception to raise or a status to answer."""

    def __init__(self, *steps) -> None:
        self.steps = list(steps)
        self.attempts = 0

    async def next(self):
        step = self.steps[min(self.attempts, len(self.steps) - 1)]
        self.attempts += 1
        if isinstance(step, BaseException):
            raise step
        return Response(step)


SCRIPT = Script(200)


class FakeAlexaAPI:
    def __init__(self, device, login) -> None:
        self.login = login

    @classmethod
    async def _process_response(cls, response, login):
        if response.status == 401:
            raise AlexapyLoginError(response.reason)
        if response.status == 429:
            raise AlexapyTooManyRequestsError(response.reason)
        if response.status >= 400:
            return None
        return response

    @backoff_like(3)
    async def _request(self, method, uri, data=None, query=None):
        response = await SCRIPT.next()
        return await self._process_response(response, self.login)

    async def _post_request(self, uri, data=None, query=None):
        return await self._request("post", uri, data, query)

    @catch_all
    async def run_behavior(self, node_data, queue_delay: float = 1.5) -> None:
        await self._post_request("/api/behaviors/preview", data={})


TARGETS = {"e1": {"id": "e1", "deviceType": "T", "customerId": "c"}}


class Gateway(FakeGateway):
    def target_for(self, serial: str):
        return TARGETS.get(serial)

    async def announce(self, announcement: dict, customer_id: str) -> None:
        await _utter_api(FakeAlexaAPI)(None, None).run_behavior({}, queue_delay=0)


def announce(script: Script, deadline_ms: int = 2000) -> dict:
    global SCRIPT
    SCRIPT = script
    result = asyncio.run(
        Session(Gateway()).handle(
            {"id": "1", "op": "announce", "targets": ["e1"], "text": "Hi", "deadlineMs": deadline_ms}
        )
    )
    return result["result"]["outcomes"][0]


class SpeechPostTests(unittest.TestCase):
    def setUp(self) -> None:
        self._first = alexa_post.RETRY_PAUSE_FIRST_S
        alexa_post.RETRY_PAUSE_FIRST_S = 0.01

    def tearDown(self) -> None:
        alexa_post.RETRY_PAUSE_FIRST_S = self._first

    def test_a_status_the_library_swallows_is_a_definite_refusal_with_its_status(self) -> None:
        row = announce(Script(400))
        self.assertFalse(row["ok"])
        self.assertNotIn("unknown", row)
        self.assertIn("400", row["error"])

    def test_a_disconnection_after_the_request_left_is_one_attempt_and_unknown(self) -> None:
        script = Script(ServerDisconnectedError("gone"))
        row = announce(script)
        self.assertEqual(script.attempts, 1)
        self.assertTrue(row["unknown"])

    def test_a_429_is_retried_by_us_and_then_speaks(self) -> None:
        script = Script(429, 429, 200)
        row = announce(script)
        self.assertEqual(row, {"targetId": "e1", "ok": True})
        self.assertEqual(script.attempts, 3)

    def test_a_429_that_never_clears_ends_inside_the_deadline_as_a_definite_failure(self) -> None:
        script = Script(429)
        row = announce(script, deadline_ms=300)
        self.assertFalse(row["ok"])
        self.assertNotIn("unknown", row)
        self.assertGreaterEqual(script.attempts, 2)

    def test_a_connect_that_never_completed_is_retried_then_reported_not_sent(self) -> None:
        script = Script(ClientConnectorError("no route"))
        row = announce(script, deadline_ms=300)
        self.assertTrue(row["notSent"])
        self.assertGreaterEqual(script.attempts, 2)

    def test_a_connect_failure_then_success_speaks_once(self) -> None:
        script = Script(ClientConnectorError("no route"), 200)
        self.assertTrue(announce(script)["ok"])

    def test_a_401_is_definite_and_a_not_contacting_refusal_is_not_sent(self) -> None:
        definite = announce(Script(401))
        self.assertNotIn("unknown", definite)
        self.assertNotIn("notSent", definite)
        never = announce(Script(AlexapyLoginError("Login error detected; not contacting API")))
        self.assertTrue(never["notSent"])

    def test_an_unreadable_answer_is_unknown(self) -> None:
        row = announce(Script(JSONDecodeError("bad json")))
        self.assertTrue(row["unknown"])

    def test_without_the_undecorated_request_the_library_path_is_used_and_still_fails_unknown(self) -> None:
        class Plain(FakeAlexaAPI):
            _request = FakeAlexaAPI._request.__wrapped__  # type: ignore[attr-defined]

        script = Script(ServerDisconnectedError("gone"))
        global SCRIPT
        SCRIPT = script

        async def go() -> Exception | None:
            try:
                await _utter_api(Plain)(None, None).run_behavior({}, queue_delay=0)
            except Exception as err:  # noqa: BLE001
                return err
            return None

        err = asyncio.run(go())
        self.assertIsInstance(err, AlexapyConnectionError)

    def test_the_real_library_keeps_the_undecorated_request(self) -> None:
        try:
            from alexapy import AlexaAPI  # type: ignore[import-not-found]
        except ImportError:
            self.skipTest("alexapy is not installed here")
        self.assertTrue(hasattr(AlexaAPI._request, "__wrapped__"))


if __name__ == "__main__":
    unittest.main()
