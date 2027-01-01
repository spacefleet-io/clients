/**
 * @req UX-I18N-18[badger-mobile,parrot,dodo]
 * @bugfix @regression-proof An iPad and an Android tablet said "Kept on this phone".
 * @covers packages/mobile-shell/src/i18n/tabletWords.ts packages/mobile-shell/src/i18n/index.ts packages/mobile-shell/src/i18n/deviceLanguage.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileUiLanguage } from "../src/i18n";

const device = vi.hoisted(() => ({ OS: "android", isPad: false, isTV: false, width: 1080, height: 600 }));
vi.mock("react-native", () => ({ Platform: device, Dimensions: { get: () => device } }));
vi.mock("../src/durableStorage", () => ({ durableStorage: {} }));

const LANGUAGES: MobileUiLanguage[] = ["en", "fr", "nl", "de", "es"];

/** Where a shared text may still name a phone on a tablet: it speaks of another device, or of a kind of device. */
const OTHER_DEVICE = /^(login\.qr\.body|settings\.advanced\.animatedBackground\.description|pairing\.deviceType\.mobile|notify\..*deviceType\.mobile|phonePairing\.(signIn\.)?step1\.\w+|eraseLibrary\.otherDeviceLine|tvPairing\.signIn\.scanWithPhone)$/;
const PHONE = /phone|téléphone|telefoon|telefon|handy|teléfono/i;

const flat = (texts: unknown, path = ""): [string, string][] =>
  typeof texts === "string" ? [[path, texts]] : Object.entries(texts as object).flatMap(([key, value]) => flat(value, path ? `${path}.${key}` : key));

const start = async (tablet: boolean) => {
  vi.resetModules();
  const shell = await import("../src/i18n");
  const { default: i18n } = await import("i18next");
  await shell.initI18n("en", tablet);
  return { shell, say: (key: string, language: string) => i18n.getFixedT(language)(key), texts: (language: string) => flat(i18n.getResourceBundle(language, "translation")) };
};

// Dodo's and Parrot's own texts are checked in each app's tests/i18n-start.test.ts.
describe("the device's name in the phone apps' shared texts", () => {
  it.each(LANGUAGES)("on a tablet, no %s text calls it a phone", async (language) => {
    const { texts } = await start(true);
    expect(texts(language).filter(([key, text]) => PHONE.test(text) && !OTHER_DEVICE.test(key))).toEqual([]);
  });

  it("keeps the sentence right around the new word", async () => {
    const { say } = await start(true);
    expect(LANGUAGES.map((language) => say("keep.remove", language))).toEqual(["Remove from this tablet", "Retirer de cette tablette", "Verwijderen van deze tablet", "Von diesem Tablet entfernen", "Quitar de esta tableta"]);
    expect(say("player.deviceTooWeak.message", "fr")).toBe("Cette tablette n'est pas assez puissante pour lire cette vidéo de façon fluide.");
    expect(say("cast.keepWifi", "es")).toBe("Mantén esta tableta en la misma Wi-Fi hasta el final: es la que envía la película al dispositivo.");
    expect(say("pairing.scan.cameraDenied", "de")).toContain("in den Einstellungen deines Tablets");
  });

  it("says tablet in the key change's own sentence too", async () => {
    const { shell } = await start(true);
    expect(shell.deviceWords("La copie reprend quand ce téléphone est en Wi-Fi.", "fr")).toBe("La copie reprend quand cette tablette est en Wi-Fi.");
  });

  it("changes nothing on a phone", async () => {
    const { shell, say } = await start(false);
    expect(say("keep.remove", "en")).toBe("Remove from this phone");
    expect(shell.deviceWords("Copying carries on when this phone is on Wi-Fi.", "en")).toBe("Copying carries on when this phone is on Wi-Fi.");
  });
});

describe("which device is a tablet", () => {
  beforeEach(() => void Object.assign(device, { OS: "android", isPad: false, isTV: false, width: 1080, height: 600 }));
  const tablet = async (as: Partial<typeof device>) => {
    Object.assign(device, as);
    return (await import("../src/i18n/deviceLanguage")).isTablet();
  };

  it("an iPad, and an Android screen 600 dp or wider on its short side, never a TV", async () => {
    expect(await tablet({})).toBe(true);
    expect(await tablet({ width: 411, height: 891 })).toBe(false);
    expect(await tablet({ width: 891, height: 411 })).toBe(false);
    expect(await tablet({ isTV: true, width: 1920, height: 1080 })).toBe(false);
    expect(await tablet({ OS: "ios", width: 430, height: 932 })).toBe(false);
    expect(await tablet({ OS: "ios", isPad: true })).toBe(true);
  });
});
