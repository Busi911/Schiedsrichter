import { expect, it } from "vitest";
import { gleicheRechte } from "./sitzungsrechte";

const konto = { vereinId: "a", istAdmin: true, istAdminLesend: false, istSystemAdmin: false };
it("akzeptiert unveränderte Rechte", () => expect(gleicheRechte(konto, konto)).toBe(true));
it.each([{ vereinId: "b" }, { istAdmin: false }, { istAdminLesend: true }, { istSystemAdmin: true }])(
  "verwirft eine Session bei Änderung von %o", (wechsel) => {
    expect(gleicheRechte(konto, { ...konto, ...wechsel })).toBe(false);
  }
);
