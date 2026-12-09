import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPreferredLocale, savePreferredLocale } from "../../src/i18n/preference.js";
import { getCurrentLocale, initRuntimeI18n, translate } from "../../src/i18n/runtime.js";

describe("dashboard locale preference", () => {
  beforeEach(() => {
    const values = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
      },
    });
    vi.stubGlobal("document", {
      cookie: "",
      body: {},
      createTreeWalker: () => ({ nextNode: () => null }),
    });
    vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
    vi.stubGlobal("MutationObserver", class { observe() {} });
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads the chosen translations when the browser comes back without a locale cookie", async () => {
    fetch.mockResolvedValueOnce(Response.json({ success: true, locale: "id" }));
    fetch.mockResolvedValueOnce(Response.json({ Settings: "Pengaturan" }));

    await savePreferredLocale("id");
    expect(fetch).toHaveBeenCalledWith("/api/locale", expect.objectContaining({
      method: "POST", body: JSON.stringify({ locale: "id" }),
    }));
    expect(document.cookie).toBe("");
    await initRuntimeI18n();
    expect(fetch).toHaveBeenLastCalledWith("/i18n/literals/id.json");
    expect(getCurrentLocale()).toBe("id");
    expect(translate("Settings")).toBe("Pengaturan");
  });

  it("prefers the last saved language when an older cookie remains", async () => {
    document.cookie = "locale=en";
    fetch.mockResolvedValueOnce(Response.json({ success: true, locale: "id" }));
    await savePreferredLocale("id");
    expect(getPreferredLocale()).toBe("id");
  });

  it("keeps the existing cookie preference when no browser preference is saved", () => {
    document.cookie = "other=1; locale=id";
    expect(getPreferredLocale()).toBe("id");
  });

  it("uses the cookie when localStorage is blocked", async () => {
    Object.defineProperty(window, "localStorage", { get: () => { throw new Error("Storage is blocked"); } });
    document.cookie = "locale=id";
    fetch.mockResolvedValueOnce(Response.json({ success: true, locale: "id" }));
    await expect(savePreferredLocale("id")).resolves.toBeUndefined();
    expect(getPreferredLocale()).toBe("id");
  });

  it("does not save a rejected language change", async () => {
    document.cookie = "locale=id";
    fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(savePreferredLocale("en")).rejects.toThrow("Locale update failed (500)");
    expect(getPreferredLocale()).toBe("id");
  });

  it("defaults to English when the cookie is malformed", () => {
    document.cookie = "locale=%ZZ";
    expect(getPreferredLocale()).toBe("en");
  });
});
