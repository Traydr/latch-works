import { expect, it } from "vitest";
import { paneViewPermissions, parsePaneViewUrl } from "./pane-view";

it("reads a server address the way it is usually typed", () => {
  expect(parsePaneViewUrl(" pane.example.com/ ")).toBe("https://pane.example.com");
  expect(parsePaneViewUrl("http://localhost:3000")).toBe("http://localhost:3000");
  expect(parsePaneViewUrl("https://example.com/pane/?tab=1#top")).toBe("https://example.com/pane");
  expect(parsePaneViewUrl("ftp://example.com")).toBeNull();
  expect(parsePaneViewUrl("")).toBeNull();
});

it("asks Chrome for the server without its port, which a match pattern cannot hold", () => {
  expect(paneViewPermissions("http://localhost:3000").origins).toEqual(["http://localhost/*"]);
});
