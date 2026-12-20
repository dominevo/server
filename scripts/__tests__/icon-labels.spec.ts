import { describe, expect, it } from "vitest";
import { ICON_KEYS } from "../../packages/types/src/device/icon-catalog.generated.js";
import { buildIconLabels, ICON_LABEL_TABLE } from "../icon-labels.js";

describe("buildIconLabels", () => {
  it("names real keys the way a person would say them", () => {
    const keys = [
      "mail-open",
      "turkish-lira",
      "a-large-small",
      "arrow-up-0-1",
      "map-pin-plus-inside",
      "bomb",
      "signal-low",
      "zoom-in",
      "wifi",
    ];
    const labels = buildIconLabels(
      keys,
      Object.fromEntries(
        keys.map((k) => [k, ICON_LABEL_TABLE[k] ?? { it: "" }]),
      ),
    );
    expect(labels.map((l) => l.it)).toEqual([
      "Posta aperta",
      "Lira turca",
      "Maiuscole/minuscole",
      "Ordine crescente 0-1 (in su)",
      "Segnaposto con più all'interno",
      "Bomba",
      "Segnale debole",
      "Ingrandisci",
      "Wi-Fi",
    ]);
    expect(labels[3]?.en).toBe("Sort up 0-1");
    expect(labels[0]?.en).toBe("Mail open");
  });

  it("has an Italian name for every catalog key and none stale", () => {
    expect(() => buildIconLabels(ICON_KEYS)).not.toThrow();
    expect(Object.keys(ICON_LABEL_TABLE)).toHaveLength(ICON_KEYS.length);
  });

  it("fails naming a key without an Italian entry", () => {
    expect(() =>
      buildIconLabels(["blinds", "zzyzx"], { blinds: { it: "Tapparella" } }),
    ).toThrow(/no Italian name: zzyzx/);
  });

  it("fails naming a table entry whose key is gone", () => {
    expect(() =>
      buildIconLabels(["blinds"], {
        blinds: { it: "Tapparella" },
        gone: { it: "Andato" },
      }),
    ).toThrow(/name no catalog key: gone/);
  });
});
