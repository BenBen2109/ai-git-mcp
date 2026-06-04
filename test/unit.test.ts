import { describe, expect, it, beforeAll } from "vitest";
import { slugify, branchName } from "../src/slug.js";
import { decodeEntities, stripHtml, statusLabel } from "../src/tickets.js";

describe("slugify", () => {
  it("lowercases and hyphenates", () => {
    expect(slugify("Add User Login")).toBe("add-user-login");
  });

  it("strips Vietnamese diacritics", () => {
    expect(slugify("Sửa lỗi đăng nhập")).toBe("sua-loi-dang-nhap");
  });

  it("collapses punctuation and trims hyphens", () => {
    expect(slugify("  Fix: the (bug)!! ")).toBe("fix-the-bug");
  });

  it("truncates without trailing hyphen", () => {
    const out = slugify("a".repeat(60), 10);
    expect(out).toBe("aaaaaaaaaa");
    expect(out.endsWith("-")).toBe(false);
  });

  it("falls back when empty", () => {
    expect(slugify("!!!")).toBe("task");
  });
});

describe("branchName", () => {
  it("builds type/<id>-<slug>", () => {
    expect(branchName("feat", 1234, "login")).toBe("feat/1234-login");
  });

  it("sanitises the type prefix", () => {
    expect(branchName("Fix Bug", 7, "x")).toBe("fix-bug/7-x");
  });
});

describe("decodeEntities", () => {
  it("decodes named, numeric and hex entities", () => {
    expect(decodeEntities("a&nbsp;b")).toBe("a b");
    expect(decodeEntities("&#65;&#x42;")).toBe("AB");
  });

  it("decodes &amp; last", () => {
    expect(decodeEntities("Tom &amp; Jerry")).toBe("Tom & Jerry");
    expect(decodeEntities("&amp;lt;")).toBe("&lt;");
  });

  it("decodes Vietnamese named entities", () => {
    expect(decodeEntities("c&agrave; ph&ecirc;".replace("&ecirc;", "ê"))).toBe("cà phê");
  });
});

describe("stripHtml", () => {
  it("removes tags and collapses whitespace", () => {
    expect(stripHtml("<p>Hello   <b>world</b></p>")).toBe("Hello world");
  });

  it("decodes entities while stripping", () => {
    expect(stripHtml("<div>Tom &amp; Jerry</div>")).toBe("Tom & Jerry");
  });
});

describe("statusLabel", () => {
  it("maps Leantime default ids via the fallback", () => {
    expect(statusLabel({ status: 0 })).toBe("Done");
    expect(statusLabel({ status: "1" })).toBe("Blocked");
    expect(statusLabel({ status: 3 })).toBe("New");
    expect(statusLabel({ status: 4 })).toBe("In Progress");
    expect(statusLabel({ status: -1 })).toBe("Archived");
  });

  it("prefers dynamic labels when provided", () => {
    const labels = { "3": "Custom Name" };
    expect(statusLabel({ status: 3 }, labels)).toBe("Custom Name");
    // falls back to defaults for ids missing from the dynamic map
    expect(statusLabel({ status: 0 }, labels)).toBe("Done");
  });

  it("falls back for unknown / missing", () => {
    expect(statusLabel({ status: 9 })).toBe("status 9");
    expect(statusLabel({})).toBe("unknown");
  });
});

describe("ticketMarkdown", () => {
  beforeAll(() => {
    process.env.LEANTIME_BASE_URL = "https://leantime.test";
    process.env.LEANTIME_API_KEY = "k";
  });

  it("renders a linked heading and collapsible details", async () => {
    const { ticketMarkdown } = await import("../src/tickets.js");
    const md = ticketMarkdown({ id: 42, headline: "Fix login", description: "<p>Broken</p>", status: 4 });
    expect(md).toContain("[#42 — Fix login](https://leantime.test/#/tickets/showTicket/42)");
    expect(md).toContain("<details open>");
    expect(md).toContain("> Broken");
    expect(md).toContain("In Progress");
  });
});
