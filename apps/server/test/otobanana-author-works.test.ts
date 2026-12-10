import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parsePostList,
  parsePostMetadata,
  parsePurchaseList,
  withCursor,
} from "../src/providers/otobanana.js";

const publicPost = {
  id: "735121d7-817c-48dc-bff7-35c87b2e4dc7",
  authorId: "b6b1aa90-cf93-4e2b-800e-0e6e66189d24",
  author: { id: "b6b1aa90-cf93-4e2b-800e-0e6e66189d24", username: "kei7241", name: "🐳𝕂𝕖𝕚" },
  postType: "voice",
  visibility: "public",
  isLocked: false,
  sale: null,
  status: "published",
  publishedAt: "2026-12-09T17:07:00.499703+09:00",
  title: "タイトル",
  body: "本文",
  voice: {
    id: "16d986da-0966-43c4-93b0-b98e0cf7efad",
    durationSeconds: 197,
    audioUrl: "https://api.otobanana.com/assets/x/hls/hls.m3u8?token=abc",
    fallbackAudioUrl: "https://media.otobanana.com/secure/assets/x/v1/master.mp3?sig=abc",
    peaksUrl: "https://media.otobanana.com/secure/assets/x/v1/peaks.json",
    thumbnailUrl: "https://media.otobanana.com/secure/assets/x/v1/md.webp",
  },
};

const lockedPost = {
  id: "778f16c9-8fe0-4baf-9acb-a58ecd12d605",
  authorId: "b6b1aa90-cf93-4e2b-800e-0e6e66189d24",
  postType: "voice",
  visibility: "purchased",
  isLocked: true,
  sale: { price: 100, previewSeconds: 0, previewChars: 24 },
  status: "published",
  title: "りあせ お試し",
  voice: { durationSeconds: 235, audioUrl: "", fallbackAudioUrl: "" },
};

describe("otobanana parsePostList", () => {
  it("maps results and keeps the cursor", () => {
    const page = parsePostList({
      results: [publicPost, lockedPost, { id: "draft", status: "draft" }],
      next: "eyJvIjpbIi1jcmVhdGVkX2F0IiwiLWlkIl19",
    });
    assert.equal(page.refs.length, 2);
    assert.equal(page.refs[0]?.workId, publicPost.id);
    assert.equal(page.refs[0]?.authorId, publicPost.authorId);
    assert.equal(page.refs[0]?.authorName, "🐳𝕂𝕖𝕚");
    assert.equal(page.refs[1]?.title, "りあせ お試し");
    assert.equal(page.nextCursor, "eyJvIjpbIi1jcmVhdGVkX2F0IiwiLWlkIl19");
  });

  it("returns empty page when payload is invalid", () => {
    assert.deepEqual(parsePostList({ nope: true }), {
      refs: [],
      nextCursor: null,
    });
  });
});

describe("otobanana withCursor", () => {
  it("replaces cursor and keeps other params", () => {
    const url = withCursor(
      "https://otobanana.com/api/posts?pageSize=100&postType=voice&author=x",
      "abc",
    );
    assert.match(url, /cursor=abc/);
    assert.match(url, /pageSize=100/);
    assert.match(url, /author=x/);
  });
});

describe("otobanana parsePurchaseList", () => {
  it("keeps readable purchases and drops gone/non-voice rows", () => {
    const page = parsePurchaseList({
      results: [
        {
          id: "p1",
          post_id: "post-1",
          post_type: "voice",
          title: "bought voice",
          author: { id: "a1", username: "u", name: "U" },
          state: "grace",
          available_until: "2026-12-17T00:00:00+09:00",
        },
        { id: "p2", post_id: "post-2", post_type: "voice", state: "gone" },
        { id: "p3", post_id: "post-3", post_type: "message", state: "available" },
      ],
      next: "cursor-2",
    });
    assert.equal(page.refs.length, 1);
    assert.equal(page.refs[0]?.workId, "post-1");
    assert.equal(page.refs[0]?.authorId, "a1");
    assert.equal(page.nextCursor, "cursor-2");
  });
});

describe("otobanana parsePostMetadata", () => {
  it("prefers the mp3 fallback and builds the new voicepost URL", () => {
    const meta = parsePostMetadata(publicPost, publicPost.id);
    assert.equal(meta.audioUrl, publicPost.voice.fallbackAudioUrl);
    assert.equal(meta.sourceUrl, `https://otobanana.com/voiceposts/${publicPost.id}`);
    assert.equal(meta.durationSeconds, 197);
    assert.equal(meta.coverUrl, publicPost.voice.thumbnailUrl);
    assert.equal(meta.createdAt, publicPost.publishedAt);
  });

  it("refuses locked paid posts", () => {
    assert.throws(
      () => parsePostMetadata(lockedPost, lockedPost.id),
      /is locked \(paid content, 100 pt\)/,
    );
  });

  it("refuses public posts without audio", () => {
    assert.throws(
      () =>
        parsePostMetadata(
          { ...publicPost, voice: { ...publicPost.voice, fallbackAudioUrl: "", audioUrl: "" } },
          publicPost.id,
        ),
      /missing audio URL/,
    );
  });
});
