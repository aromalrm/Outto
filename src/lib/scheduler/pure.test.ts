import { describe, expect, it } from "vitest";
import { capsFor, latestOwnPost, postForComment, publicIdFromUrl, randomGap, replySubject, textToHtml } from "./pure";

describe("capsFor", () => {
  it("applies warm-up and maps profile views to the task action", () => {
    const now = new Date("2027-01-10T10:00:00Z");
    const caps = capsFor("linkedin", null, "2027-01-08T09:00:00Z", now); // day 3
    expect(caps).toEqual({
      invite: { daily: 11, weekly: 100 },
      message: { daily: 25 },
      view_profile: { daily: 80 },
      like_post: { daily: 40 },
      comment_post: { daily: 9 },
      voice_note: { daily: 7 },
      inmail: { daily: 5, weekly: 40 },
    });
    expect(capsFor("email", { email: { daily: 25 } }, null, now)).toEqual({ email: { daily: 25 } });
  });
});

describe("helpers", () => {
  it("keeps the gap inside the range", () => {
    expect(randomGap(45, 180, () => 0)).toBe(45);
    expect(randomGap(45, 180, () => 1)).toBe(180);
  });
  it("escapes and paragraphs email text", () => {
    expect(textToHtml("Hi <Jane>,\n\nLine one\nline two", "Alex\nAcme")).toBe(
      "<p>Hi &lt;Jane&gt;,</p><p>Line one<br>line two</p><br><p>Alex<br>Acme</p>",
    );
  });
  it("reads a LinkedIn public id", () => {
    expect(publicIdFromUrl("https://www.linkedin.com/in/jane-doe-42")).toBe("jane-doe-42");
    expect(publicIdFromUrl(null)).toBeNull();
  });
});

describe("replySubject", () => {
  it("prefixes once", () => {
    expect(replySubject("Intro")).toBe("Re: Intro");
    expect(replySubject("Re: Intro")).toBe("Re: Intro");
    expect(replySubject("RE: re: Intro")).toBe("Re: Intro");
  });
});

describe("post picking", () => {
  const now = new Date("2027-01-10T10:00:00Z");
  const posts = [
    { social_id: "urn:li:activity:3", share_url: "https://www.linkedin.com/posts/a-3?utm=x", parsed_datetime: "2027-01-09T09:00:00Z", is_repost: true },
    { social_id: "urn:li:activity:2", share_url: "https://www.linkedin.com/posts/a-2", parsed_datetime: "2027-01-05T09:00:00Z" },
    { social_id: "urn:li:activity:1", share_url: "https://www.linkedin.com/posts/a-1", parsed_datetime: "2026-11-01T09:00:00Z" },
    { social_id: "urn:li:activity:0", share_url: "https://www.linkedin.com/posts/a-0" },
  ];

  it("picks the newest original post within the age limit", () => {
    expect(latestOwnPost(posts, now, 30)?.social_id).toBe("urn:li:activity:2");
    expect(latestOwnPost(posts.slice(2), now, 30)).toBeNull(); // too old, or no date
    expect(latestOwnPost(posts.slice(2), now, 90)?.social_id).toBe("urn:li:activity:1");
  });

  it("comments only on the post the draft was written about", () => {
    expect(postForComment(posts, "https://www.linkedin.com/posts/a-2/", now, 30)?.social_id).toBe("urn:li:activity:2");
    expect(postForComment(posts, "https://www.linkedin.com/posts/a-1", now, 30)).toBeNull(); // now too old
    expect(postForComment(posts, "https://www.linkedin.com/posts/deleted", now, 30)).toBeNull();
    expect(postForComment(posts, null, now, 30)?.social_id).toBe("urn:li:activity:2");
  });
});
