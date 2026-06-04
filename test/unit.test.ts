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

describe("formatPrMessage", () => {
  it("renders Author/PR/Preview/Ticket/Feat with ticket title as Feat", async () => {
    process.env.PR_PREVIEW_URL_TEMPLATE = "https://frontend-preview-{pr}--anymatemeproject.netlify.app";
    const { formatPrMessage } = await import("../src/slack.js");
    const msg = formatPrMessage(
      { title: "PR title", url: "https://github.com/o/r/pull/2514", author: "khanhld" },
      { url: "https://lt/showTicket/3510", id: 3510, headline: "Fix Ctrl+A" }
    );
    expect(msg).toContain("*Author:* khanhld");
    expect(msg).toContain("*PR:* <https://github.com/o/r/pull/2514>");
    expect(msg).toContain("*Preview:* <https://frontend-preview-2514--anymatemeproject.netlify.app>");
    expect(msg).toContain("*Ticket:* <https://lt/showTicket/3510|#3510 Fix Ctrl+A>");
    expect(msg).toContain("*Feat:* Fix Ctrl+A");
  });

  it("uses PR title as Feat and omits Preview/Ticket when absent", async () => {
    delete process.env.PR_PREVIEW_URL_TEMPLATE;
    const { formatPrMessage } = await import("../src/slack.js");
    const msg = formatPrMessage({ title: "Only PR", url: "https://github.com/o/r/pull/9" });
    expect(msg).toContain("*Feat:* Only PR");
    expect(msg).not.toContain("Preview:");
    expect(msg).not.toContain("Ticket:");
  });

  it("adds a Reviewers line with resolved mentions", async () => {
    const { formatPrMessage } = await import("../src/slack.js");
    const msg = formatPrMessage({ title: "x", url: "https://github.com/o/r/pull/1" }, null, ["<@U1>", "<!here>"]);
    expect(msg).toContain("*Reviewers:* <@U1> <!here>");
  });
});

describe("resolveMentions", () => {
  it("resolves names via map, raw ids, here/channel, and skips unknowns", async () => {
    const { resolveMentions } = await import("../src/slack.js");
    const map = { khanhld: "U012ABC", devs: "S999TEAM" };
    expect(resolveMentions("khanhld, here, U777ZZZ, devs, nobody", map)).toEqual([
      "<@U012ABC>",
      "<!here>",
      "<@U777ZZZ>",
      "<!subteam^S999TEAM>",
    ]);
  });

  it("returns [] for empty/undefined", async () => {
    const { resolveMentions } = await import("../src/slack.js");
    expect(resolveMentions(undefined, {})).toEqual([]);
    expect(resolveMentions("", {})).toEqual([]);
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
