import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mapUserSearchHits,
  normalizeUsernameInput,
  parseOnairPayload,
  pickExactUsername,
} from "../src/providers/otobanana-live.js";

describe("otobanana live helpers", () => {
  it("strips leading @ from username input", () => {
    assert.equal(normalizeUsernameInput("@hideyooooooooo"), "hideyooooooooo");
    assert.equal(normalizeUsernameInput("  name  "), "name");
  });

  it("picks exact username from search payload", () => {
    const payload = {
      results: [
        { id: "u1", username: "other", name: "O" },
        { id: "u2", username: "hideyooooooooo", name: "H" },
      ],
    };
    const hit = pickExactUsername(payload, "hideyooooooooo");
    assert.deepEqual(hit, {
      authorId: "u2",
      username: "hideyooooooooo",
      displayName: "H",
    });
  });

  it("rejects zero or multiple exact username matches", () => {
    assert.equal(
      pickExactUsername({ results: [{ id: "u1", username: "a" }] }, "b"),
      null,
    );
    assert.equal(
      pickExactUsername(
        {
          results: [
            { id: "u1", username: "x" },
            { id: "u2", username: "x" },
          ],
        },
        "x",
      ),
      null,
    );
  });

  it("maps partial user search hits", () => {
    const hits = mapUserSearchHits({
      results: [
        { id: "u1", username: "alice", name: "Alice" },
        { id: "u2", username: "alicia", name: "Alicia" },
        { id: "  ", username: "skip" },
      ],
    });
    assert.equal(hits.length, 2);
    assert.deepEqual(hits[0], {
      authorId: "u1",
      username: "alice",
      displayName: "Alice",
    });
    assert.equal(hits[1]?.authorId, "u2");
  });

  it("parses livestream payload", () => {
    const room = parseOnairPayload({
      id: "06d3b322-331e-4c63-bd42-7cc9c320648d",
      title: "直播标题",
      streamerId: "0ebb6bae-2464-4f7c-b79d-0ed6320be3eb",
      streamerName: "黒瀬よう",
      status: "live",
      startedAt: "2026-12-10T00:45:33.162802+09:00",
      viewerCount: 3,
    });
    assert.ok(room);
    assert.equal(room.roomId, "06d3b322-331e-4c63-bd42-7cc9c320648d");
    assert.equal(room.authorId, "0ebb6bae-2464-4f7c-b79d-0ed6320be3eb");
    assert.equal(room.displayName, "黒瀬よう");
    assert.equal(room.streamService, "rtc");
    assert.equal(room.isOpen, true);
    assert.equal(room.listenerCount, 3);
  });

  it("returns null for offline/invalid onair payload", () => {
    assert.equal(parseOnairPayload({}), null);
    assert.equal(parseOnairPayload(null), null);
  });
});
