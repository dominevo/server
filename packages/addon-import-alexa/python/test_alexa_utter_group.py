"""One speak/announce request is one Amazon call for all its targets, and it has a deadline.

alexapy 1.29.20 `send_announcement(targets=[...])` builds `target.devices` as a list of
{deviceSerialNumber, deviceTypeId}, one entry per device with its own type, so one
announcement may name Echoes of different kinds. These tests must not contact Amazon.
"""

from __future__ import annotations

import asyncio
import sys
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
            raise RuntimeError("amazon said no")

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
