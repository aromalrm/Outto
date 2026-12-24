# Outto browser extension

Chrome (Manifest V3). It does two things:

- **Connect LinkedIn**: sends this browser's LinkedIn session (`li_at`, `li_a` for Sales Navigator or
  Recruiter, and the browser's user agent) to Outto, which connects the account through Unipile.
  With "Keep it connected" on, it checks every hour and refreshes the session from this browser
  when LinkedIn ends it. The cookies go only to your Outto and are never stored by the extension.
- **Add to Outto**: a button on LinkedIn pages. On a profile it adds that person; on a search or
  Sales Navigator search it opens Outto's importer with that search; on posts, events and groups
  it adds the people linked on the page. It only reads pages, it never clicks or types on LinkedIn.

It signs in with OAuth (the same flow MCP clients use) and calls `/api/extension/*`.

## Build

```bash
OUTTO_URL=https://app.example.com pnpm ext:build
```

This writes `extension/dist` (load it with "Load unpacked" in `chrome://extensions`) and, where
`zip` is installed, `extension/outto-extension.zip` for the Chrome Web Store. `OUTTO_URL` is the
address it signs in to first; people on a custom domain change it in the popup.

Using LinkedIn yourself in the same browser can end the session Outto uses: a separate Chrome
profile for the connected account is safest.
