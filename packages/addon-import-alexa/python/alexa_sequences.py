"""Speak and announce payloads, the shape alexapy forwards to Amazon.

Built here so the protocol tests can see them without importing alexapy
and without contacting Amazon.
"""

from __future__ import annotations

from typing import TypedDict


class EchoTarget(TypedDict):
    id: str
    deviceType: str
    customerId: str


def _speak_node(target: EchoTarget, text: str, locale: str) -> dict:
    return {
        "@type": "com.amazon.alexa.behaviors.model.OpaquePayloadOperationNode",
        "type": "Alexa.Speak",
        "operationPayload": {
            "deviceType": target["deviceType"],
            "deviceSerialNumber": target["id"],
            "locale": locale,
            "customerId": target["customerId"],
            "textToSpeak": text,
        },
    }


def build_group_speak_sequence(targets: list[EchoTarget], text: str, locale: str) -> dict:
    """Speech at each Echo's current volume. One Echo is one node; several run in parallel in one call."""
    nodes = [_speak_node(target, text, locale) for target in targets]
    start = (
        nodes[0]
        if len(nodes) == 1
        else {
            "@type": "com.amazon.alexa.behaviors.model.ParallelNode",
            "nodesToExecute": nodes,
        }
    )
    return {"@type": "com.amazon.alexa.behaviors.model.Sequence", "startNode": start}


def build_speak_sequence(target: EchoTarget, text: str, locale: str) -> dict:
    """Speech at the Echo's current volume. Speak honours Do Not Disturb on the device."""
    return build_group_speak_sequence([target], text, locale)


def build_group_announcement(targets: list[EchoTarget], text: str, locale: str) -> dict:
    """Chime plus speech to every Echo in one announcement; each device carries its own type.

    The caller skips a device that is in Do Not Disturb. All targets share one customer.
    """
    customer_id = targets[0]["customerId"]
    return {
        "customerId": customer_id,
        "expireAfter": "PT5S",
        "content": [
            {
                "locale": locale,
                "display": {"title": "Dominevo", "body": text},
                "speak": {"type": "text", "value": text},
            }
        ],
        "target": {
            "customerId": customer_id,
            "devices": [
                {"deviceSerialNumber": target["id"], "deviceTypeId": target["deviceType"]}
                for target in targets
            ],
        },
    }


def build_announcement(target: EchoTarget, text: str, locale: str) -> dict:
    """Chime plus speech. The caller skips a device that is in Do Not Disturb."""
    return build_group_announcement([target], text, locale)


def build_volume_node(target: EchoTarget, level: int, locale: str) -> dict:
    """The behaviour node that sets an Echo's volume. `level` is a whole percent, 0 to 100."""
    return {
        "@type": "com.amazon.alexa.behaviors.model.OpaquePayloadOperationNode",
        "type": "Alexa.DeviceControls.Volume",
        "operationPayload": {
            "deviceType": target["deviceType"],
            "deviceSerialNumber": target["id"],
            "locale": locale,
            "customerId": target["customerId"],
            "value": level,
        },
    }
