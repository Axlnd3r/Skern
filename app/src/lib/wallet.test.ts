import { describe, expect, it } from "vitest";
import { connectErrorText, switchErrorText, walletChoices, walletRequestProblem, type ConnectorInfo } from "./wallet";

const smart: ConnectorInfo = { id: "coinbaseWalletSDK", name: "Coinbase Wallet", type: "coinbaseWallet" };
const generic: ConnectorInfo = { id: "injected", name: "Injected", type: "injected" };
const metamask: ConnectorInfo = { id: "io.metamask", name: "MetaMask", type: "injected" };
const rabby: ConnectorInfo = { id: "io.rabby", name: "Rabby Wallet", type: "injected" };

describe("walletChoices", () => {
  it("offers the Smart Wallet and a generic browser wallet when no wallet announced itself", () => {
    const c = walletChoices([smart, generic]);
    expect(c.map((x) => x.kind)).toEqual(["smart", "browser"]);
    expect(c[0]?.label).toMatch(/Coinbase Smart Wallet/);
    expect(c[1]?.label).toMatch(/browser wallet/i);
  });
  it("lists each discovered wallet by name and hides the generic entry", () => {
    const c = walletChoices([smart, generic, metamask, rabby]);
    expect(c.map((x) => x.label)).toEqual([expect.stringMatching(/Smart Wallet/), "MetaMask", "Rabby Wallet"]);
    expect(c.some((x) => x.id === "injected")).toBe(false);
  });
  it("deduplicates by id and drops anything without an id", () => {
    const c = walletChoices([smart, metamask, metamask, { id: "", name: "x", type: "injected" }]);
    expect(c.map((x) => x.id)).toEqual(["coinbaseWalletSDK", "io.metamask"]);
  });
  it("cleans a hostile wallet name (it comes from the page, via EIP-6963)", () => {
    const c = walletChoices([{ id: "evil", name: "<img src=x onerror=alert(1)>" + "A".repeat(100), type: "injected" }]);
    expect(c[0]?.label).not.toMatch(/[<>]/);
    expect((c[0]?.label ?? "").length).toBeLessThanOrEqual(30);
  });
});

describe("connectErrorText: plain language, no raw RPC text", () => {
  it("wallet rejection", () => {
    const e = Object.assign(new Error("User rejected the request. Details: {rpc: https://x.example}"), { name: "UserRejectedRequestError", code: 4001 });
    expect(connectErrorText(e, "browser")).toMatch(/closed|declined|rejected/i);
    expect(connectErrorText(e, "browser")).not.toMatch(/rpc|https|Details/i);
  });
  it("finds the cause in a wrapped error", () => {
    const inner = Object.assign(new Error("x"), { code: 4001 });
    const e = Object.assign(new Error("wrapper http://rpc.example"), { cause: inner });
    expect(connectErrorText(e, "browser")).toMatch(/closed|declined|rejected/i);
  });
  it("no browser wallet installed", () => {
    const e = Object.assign(new Error("Provider not found."), { name: "ProviderNotFoundError" });
    expect(connectErrorText(e, "browser")).toMatch(/install|no browser wallet/i);
  });
  it("request already open in the wallet (-32002)", () => {
    expect(connectErrorText(Object.assign(new Error("pending"), { code: -32002 }), "browser")).toMatch(/already|open/i);
  });
  it("chain switch or add failures name Base Sepolia", () => {
    const e = Object.assign(new Error("Unrecognized chain ID"), { code: 4902 });
    expect(connectErrorText(e, "browser")).toMatch(/Base Sepolia/);
    expect(connectErrorText(Object.assign(new Error("x"), { name: "SwitchChainError" }), "smart")).toMatch(/Base Sepolia/);
  });
  it("an unknown Smart Wallet failure points at the blocked-network case and the alternative", () => {
    const t = connectErrorText(new TypeError("Failed to fetch https://keys.coinbase.com/connect"), "smart");
    expect(t).toMatch(/browser wallet/i);
    expect(t).not.toMatch(/keys\.coinbase\.com|https|fetch/i);
  });
  it("an unknown browser wallet failure is generic and never echoes the message", () => {
    const t = connectErrorText(new Error("internal: nonce 0x12 at https://rpc.example/key123"), "browser");
    expect(t).not.toMatch(/nonce|rpc|key123|https/i);
    expect(t.length).toBeGreaterThan(10);
  });
  it("handles non-error values", () => {
    expect(connectErrorText(undefined, "browser").length).toBeGreaterThan(10);
    expect(connectErrorText("boom", "smart").length).toBeGreaterThan(10);
  });
});

describe("4100 (account not authorized) in connect and switch", () => {
  const e = Object.assign(new Error("The requested method and/or account has not been authorized by the user."), { code: 4100 });
  it("connect and switch give guidance, never the raw wallet text", () => {
    for (const t of [connectErrorText(e, "browser"), connectErrorText(e, "smart"), switchErrorText(e)]) {
      expect(t).toMatch(/allow this site/i);
      expect(t).not.toMatch(/requested method|authorized by the user/i);
    }
  });
});

describe("switchErrorText", () => {
  it("rejection versus failure, both mention Base Sepolia", () => {
    expect(switchErrorText(Object.assign(new Error("x"), { code: 4001 }))).toMatch(/declined|rejected|closed/i);
    expect(switchErrorText(new Error("RPC 500 at https://x"))).toMatch(/Base Sepolia/);
    expect(switchErrorText(new Error("RPC 500 at https://x"))).not.toMatch(/https|500/);
  });
});

describe("walletRequestProblem: EIP-1193 4001 and 4100", () => {
  const coded = (code: number, message = "raw wallet text https://rpc.example/key123") => Object.assign(new Error(message), { code });
  it("recognizes 4100 (account not authorized) and 4001 (declined), also deep in the cause chain", () => {
    expect(walletRequestProblem(coded(4100))?.kind).toBe("unauthorized");
    expect(walletRequestProblem(coded(4001))?.kind).toBe("rejected");
    expect(walletRequestProblem(Object.assign(new Error("wrapped"), { cause: Object.assign(new Error("w2"), { cause: coded(4100) }) }))?.kind).toBe("unauthorized");
    expect(walletRequestProblem(Object.assign(new Error("x"), { name: "UnauthorizedProviderError" }))?.kind).toBe("unauthorized");
    expect(walletRequestProblem(Object.assign(new Error("x"), { name: "UserRejectedRequestError" }))?.kind).toBe("rejected");
  });
  it("the unauthorized text tells the user what to do and never repeats the raw wallet text", () => {
    const t = walletRequestProblem(coded(4100, "The requested method and/or account has not been authorized by the user."))?.text ?? "";
    expect(t).toMatch(/not connected to this site/i);
    expect(t).toMatch(/disconnect/i);
    expect(t).toMatch(/connect again/i);
    expect(t).toMatch(/nothing was sent/i);
    expect(t).not.toMatch(/requested method|authorized by the user/i);
  });
  it("the rejected text says the request was declined and nothing was sent", () => {
    expect(walletRequestProblem(coded(4001))?.text).toMatch(/declined|rejected/i);
    expect(walletRequestProblem(coded(4001))?.text).toMatch(/nothing was sent/i);
  });
  it("other errors and odd values are not a wallet request problem", () => {
    for (const v of [undefined, null, "boom", 4100, new Error("x"), coded(-32002), coded(4900)]) expect(walletRequestProblem(v)).toBeUndefined();
  });
});
