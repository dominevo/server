"""One speak/announce request is one Amazon call for all its targets, and it has a deadline.

alexapy 1.29.20 `send_announcement(targets=[...])` builds `target.devices` as a list of
{deviceSerialNumber, deviceTypeId}, one entry per device with its own type, so one
announcement may name Echoes of different kinds. These tests must not contact Amazon.
"""

from __future__ import annotations

import asyncio
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import alexa_protocol
from alexa_protocol import Session
from test_alexa_protocol import FakeGateway

TARGETS = {
    "e1": {"id": "e1", "deviceType": "TYPE_A", "customerId": "cust"},
    "e2": {"id": "e2", "deviceType": "TYPE_B", "customerId": "cust"},
    "e3": {"id": "e3", "deviceType": "TYPE_A", "customerId": "other"},
}


class GroupGateway(FakeGateway):
    def target_for(self, serial: str):
        return TARGETS.get(serial)


class AlexapyTooManyRequestsError(Exception):
    """Named like the library's: the classification goes by name."""


class ConnectionTimeoutError(asyncio.TimeoutError):
    """Named like aiohttp's connect-phase timeout."""


class Stalled(GroupGateway):
    async def announce(self, announcement: dict, customer_id: str) -> None:
        await asyncio.sleep(30)


def run(session: Session, message: dict) -> dict:
    return asyncio.run(session.handle(message))


class GroupedUtterTests(unittest.TestCase):
    def test_an_announcement_to_several_echoes_is_one_call_with_all_their_devices(self) -> None:
        gateway = GroupGateway()
        result = run(
            Session(gateway),
            {"id": "1", "op": "announce", "targets": ["e1", "e2"], "text": "Hello"},
        )
        self.assertEqual(len(gateway.announced), 1)
        devices = gateway.announced[0]["target"]["devices"]
        self.assertEqual(
            devices,
            [
                {"deviceSerialNumber": "e1", "deviceTypeId": "TYPE_A"},
                {"deviceSerialNumber": "e2", "deviceTypeId": "TYPE_B"},
            ],
        )
        self.assertEqual(
            result["result"]["outcomes"],
            [{"targetId": "e1", "ok": True}, {"targetId": "e2", "ok": True}],
        )

    def test_speech_to_several_echoes_is_one_parallel_call(self) -> None:
        gateway = GroupGateway()
        run(Session(gateway), {"id": "1", "op": "speak", "targets": ["e1", "e2"], "text": "Hi"})
        self.assertEqual(len(gateway.spoken), 1)
        start = gateway.spoken[0]["sequence"]["startNode"]
        self.assertTrue(start["@type"].endswith("ParallelNode"))
        self.assertEqual(
            [node["operationPayload"]["deviceSerialNumber"] for node in start["nodesToExecute"]],
            ["e1", "e2"],
        )

    def test_echoes_of_another_customer_are_a_call_of_their_own(self) -> None:
        gateway = GroupGateway()
        run(Session(gateway), {"id": "1", "op": "announce", "targets": ["e1", "e3"], "text": "Hi"})
        self.assertEqual(len(gateway.announced), 2)

    def test_an_unknown_echo_is_refused_without_stopping_the_others(self) -> None:
        gateway = GroupGateway()
        result = run(
            Session(gateway),
            {"id": "1", "op": "announce", "targets": ["nope", "e1"], "text": "Hi"},
        )
        self.assertEqual(len(gateway.announced), 1)
        self.assertEqual(
            result["result"]["outcomes"],
            [{"targetId": "nope", "ok": False, "error": "unknown echo"}, {"targetId": "e1", "ok": True}],
        )

    def test_a_failed_group_call_fails_every_target_of_it(self) -> None:
        gateway = GroupGateway()

        async def boom(announcement: dict, customer_id: str) -> None:
            raise AlexapyTooManyRequestsError("amazon said no")

        gateway.announce = boom  # type: ignore[method-assign]
        result = run(
            Session(gateway),
            {"id": "1", "op": "announce", "targets": ["e1", "e2"], "text": "Hi"},
        )
        self.assertEqual(
            result["result"]["outcomes"],
            [
                {"targetId": "e1", "ok": False, "error": "amazon said no"},
                {"targetId": "e2", "ok": False, "error": "amazon said no"},
            ],
        )


def announce_raising(error: BaseException) -> GroupGateway:
    gateway = GroupGateway()

    async def boom(announcement: dict, customer_id: str) -> None:
        raise error

    gateway.announce = boom  # type: ignore[method-assign]
    return gateway


class UtterClassificationTests(unittest.TestCase):
    def one(self, error: BaseException) -> dict:
        result = run(
            Session(announce_raising(error)),
            {"id": "1", "op": "announce", "targets": ["e1"], "text": "Hi"},
        )
        return result["result"]["outcomes"][0]

    def test_an_answer_of_amazon_is_a_definite_failure(self) -> None:
        row = self.one(AlexapyTooManyRequestsError("429"))
        self.assertEqual(row, {"targetId": "e1", "ok": False, "error": "429"})

    def test_a_connection_lost_after_the_request_may_have_left_is_unknown(self) -> None:
        row = self.one(ConnectionResetError("reset by peer"))
        self.assertTrue(row["unknown"])
        self.assertNotIn("notSent", row)

    def test_an_unnamed_failure_is_unknown_not_definite(self) -> None:
        row = self.one(RuntimeError("something"))
        self.assertTrue(row["unknown"])

    def test_a_connect_failure_never_left(self) -> None:
        row = self.one(ConnectionRefusedError("refused"))
        self.assertTrue(row["notSent"])
        self.assertNotIn("unknown", row)

    def test_the_librarys_connect_timeout_is_not_sent(self) -> None:
        row = self.one(ConnectionTimeoutError("connect"))
        self.assertTrue(row["notSent"])

    def test_the_librarys_own_timeout_is_unknown_with_its_own_message(self) -> None:
        row = self.one(asyncio.TimeoutError())
        self.assertTrue(row["unknown"])
        self.assertIn("Amazon client timed out", row["error"])
        self.assertNotIn("within", row["error"])

    def test_our_deadline_has_its_own_message(self) -> None:
        result = run(
            Session(Stalled()),
            {"id": "1", "op": "announce", "targets": ["e1"], "text": "Hi", "deadlineMs": 50},
        )
        self.assertIn("worker's own deadline", result["result"]["outcomes"][0]["error"])


class SharedDeadlineTests(unittest.TestCase):
    def test_two_customers_share_one_deadline(self) -> None:
        gateway = GroupGateway()

        async def slow(announcement: dict, customer_id: str) -> None:
            await asyncio.sleep(0.2 if customer_id == "cust" else 5)

        gateway.announce = slow  # type: ignore[method-assign]
        started = time.monotonic()
        result = run(
            Session(gateway),
            {"id": "1", "op": "announce", "targets": ["e1", "e3"], "text": "Hi", "deadlineMs": 300},
        )
        elapsed = time.monotonic() - started
        by_id = {row["targetId"]: row for row in result["result"]["outcomes"]}
        self.assertTrue(by_id["e1"]["ok"])
        self.assertTrue(by_id["e3"]["unknown"])
        self.assertLess(elapsed, 0.45)  # a fresh 0.3 s for the second customer would be 0.5 s

    def test_a_customer_whose_call_never_started_is_not_sent(self) -> None:
        result = run(
            Session(Stalled()),
            {"id": "1", "op": "announce", "targets": ["e1", "e3"], "text": "Hi", "deadlineMs": 50},
        )
        by_id = {row["targetId"]: row for row in result["result"]["outcomes"]}
        self.assertTrue(by_id["e1"]["unknown"])
        self.assertTrue(by_id["e3"]["notSent"])
        self.assertNotIn("unknown", by_id["e3"])


class UtterDeadlineTests(unittest.TestCase):
    def test_a_stuck_call_is_cut_at_the_deadline_and_reported_unknown(self) -> None:
        result = run(
            Session(Stalled()),
            {"id": "1", "op": "announce", "targets": ["e1", "e2"], "text": "Hi", "deadlineMs": 50},
        )
        outcomes = result["result"]["outcomes"]
        self.assertEqual([row["targetId"] for row in outcomes], ["e1", "e2"])
        for row in outcomes:
            self.assertFalse(row["ok"])
            self.assertTrue(row["unknown"])
            self.assertIn("outcome unknown", row["error"])

    def test_without_a_deadline_the_worker_applies_its_own_bound(self) -> None:
        saved = alexa_protocol.SPEAK_CALL_DEADLINE_S
        alexa_protocol.SPEAK_CALL_DEADLINE_S = 0.05
        try:
            result = run(
                Session(Stalled()),
                {"id": "1", "op": "announce", "targets": ["e1"], "text": "Hi"},
            )
        finally:
            alexa_protocol.SPEAK_CALL_DEADLINE_S = saved
        self.assertTrue(result["result"]["outcomes"][0]["unknown"])

    def test_the_deadline_never_exceeds_the_workers_own_bound(self) -> None:
        saved = alexa_protocol.SPEAK_CALL_DEADLINE_S
        alexa_protocol.SPEAK_CALL_DEADLINE_S = 0.05
        try:
            result = run(
                Session(Stalled()),
                {"id": "1", "op": "announce", "targets": ["e1"], "text": "Hi", "deadlineMs": 600000},
            )
        finally:
            alexa_protocol.SPEAK_CALL_DEADLINE_S = saved
        self.assertTrue(result["result"]["outcomes"][0]["unknown"])


if __name__ == "__main__":
    unittest.main()
