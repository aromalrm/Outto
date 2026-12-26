import { firstLine, pageKind, profileUrl, type PageProfile } from "./linkedin";
import { send, type Me } from "./messages";

/**
 * The "Outto" button on LinkedIn pages. On a profile it adds that person; on a search it hands the
 * search to Outto's importer (which pages through it at a safe pace); anywhere else it adds the
 * people linked on the page: post reactions and comments, event attendees, group members.
 * It only reads the page; it never clicks or types on LinkedIn.
 */

const host = document.createElement("div");
host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483646";
const root = host.attachShadow({ mode: "closed" });
root.innerHTML = `<style>
  :host { all: initial; }
  * { box-sizing: border-box; font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
  .fab { padding: 8px 14px; background: #111; color: #fff; border: 0; cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.2); }
  .panel { position: absolute; right: 0; bottom: 44px; width: 300px; background: #fff; border: 1px solid #ddd; box-shadow: 0 6px 24px rgba(0,0,0,.15); padding: 12px; }
  .panel[hidden] { display: none; }
  h3 { margin: 0 0 6px; font-weight: 600; }
  p { margin: 6px 0; }
  .muted { color: #6b6b6b; font-size: 12px; }
  select, input { width: 100%; padding: 6px; border: 1px solid #ddd; margin-top: 6px; }
  button.go { margin-top: 8px; padding: 6px 10px; background: #111; color: #fff; border: 1px solid #111; cursor: pointer; }
  button.alt { margin-top: 8px; padding: 6px 10px; background: #fff; color: #111; border: 1px solid #111; cursor: pointer; }
  button:disabled { opacity: .5; }
  .msg { margin-top: 8px; padding: 6px; background: #f4f4f4; }
</style>
<div class="panel" hidden></div>
<button class="fab">Outto</button>`;
const panel = root.querySelector<HTMLDivElement>(".panel")!;
const fab = root.querySelector<HTMLButtonElement>(".fab")!;

// ---------------------------------------------------------------- reading the page

function profileOnPage(): PageProfile | null {
  const url = profileUrl(location.href);
  if (!url) return null;
  const main = document.querySelector("main") ?? document.body;
  const name = firstLine(main.querySelector("h1")?.textContent);
  const headline = firstLine(main.querySelector(".text-body-medium")?.textContent);
  const loc = firstLine(main.querySelector(".text-body-small.inline")?.textContent);
  return { linkedin_url: url, full_name: name, headline, location: loc };
}

/** People linked on the page, skipping LinkedIn's own header and the "Me" menu. */
function peopleOnPage(): PageProfile[] {
  const seen = new Map<string, PageProfile>();
  const own = profileUrl(document.querySelector<HTMLAnchorElement>(".global-nav__me a, a.global-nav__primary-link-me-menu-trigger")?.href ?? "");
  for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]'))) {
    if (a.closest("header, nav, .global-nav, aside.msg-overlay-container")) continue;
    const url = profileUrl(a.href);
    if (!url || url === own) continue;
    const name =
      firstLine(a.querySelector('span[aria-hidden="true"]')?.textContent) ??
      firstLine(a.textContent) ??
      firstLine(a.querySelector("img")?.getAttribute("alt"));
    const prev = seen.get(url);
    if (!prev || (!prev.full_name && name)) seen.set(url, { linkedin_url: url, full_name: name });
  }
  return [...seen.values()];
}

// ---------------------------------------------------------------- the panel

type Props = Record<string, unknown> & { style?: string };
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...kids: (Node | string | null | false | undefined)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { style, ...rest } = props;
  Object.assign(e, rest);
  if (style) e.setAttribute("style", style);
  for (const k of kids) if (k) e.append(k);
  return e;
}

function note(text: string) {
  panel.querySelector(".msg")?.remove();
  panel.append(el("p", { className: "msg", textContent: text }));
}

function listPicker(me: Me) {
  const select = el("select");
  select.append(el("option", { value: "", textContent: "New list…" }));
  for (const l of me.lists) select.append(el("option", { value: l.id, textContent: l.name }));
  const name = el("input", {
    placeholder: "New list name",
    value: `LinkedIn ${new Date().toLocaleDateString()}`,
  });
  select.onchange = () => (name.style.display = select.value ? "none" : "");
  return {
    nodes: [select, name],
    value: () => (select.value ? { listId: select.value } : { listName: name.value.trim() || "LinkedIn" }),
  };
}

async function addPeople(profiles: PageProfile[], target: { listId?: string; listName?: string }, btn: HTMLButtonElement) {
  btn.disabled = true;
  try {
    let inserted = 0;
    let updated = 0;
    let suppressed = 0;
    let review = 0;
    let listId = target.listId;
    for (let i = 0; i < profiles.length; i += 250) {
      const r = await send<{
        list_id: string;
        inserted: number;
        updated: number;
        suppressed: number;
        review?: number;
      }>({
        type: "addLeads",
        ...(listId ? { listId } : { listName: target.listName }),
        pageUrl: location.href,
        profiles: profiles.slice(i, i + 250),
      });
      listId = r.list_id;
      inserted += r.inserted;
      updated += r.updated;
      suppressed += r.suppressed;
      review += r.review ?? 0;
    }
    // people already in another list or campaign wait on the list for review instead of joining it
    note(
      `Added ${inserted} new, ${updated - review} already in Outto${suppressed ? `, ${suppressed} suppressed` : ""}.` +
        (review ? ` ${review} already in another list or campaign: review them on the list.` : ""),
    );
    const open = el("button", {
      className: "alt",
      textContent: "Open the list",
    });
    open.onclick = () => void send({ type: "openOutto", path: `/leads?list=${listId}` });
    panel.append(open);
  } catch (err) {
    note(err instanceof Error ? err.message : "Couldn't add them.");
  } finally {
    btn.disabled = false;
  }
}

async function open() {
  panel.hidden = false;
  panel.replaceChildren(el("p", { className: "muted", textContent: "Loading…" }));
  let me: Me;
  try {
    me = await send<Me>({ type: "me" });
  } catch (err) {
    panel.replaceChildren(
      el("p", {
        textContent: err instanceof Error ? err.message : "Couldn't reach Outto.",
      }),
      el("p", {
        className: "muted",
        textContent: "Open the Outto extension from the toolbar to sign in.",
      }),
    );
    return;
  }
  const kind = pageKind(location.href);
  const picker = listPicker(me);
  panel.replaceChildren(el("h3", { textContent: "Add to Outto" }), el("p", { className: "muted", textContent: me.workspace.name }));

  if (kind === "search" || kind === "sales_search") {
    const go = el("button", {
      className: "go",
      textContent: "Import this search",
    });
    go.onclick = () =>
      void send({
        type: "openOutto",
        path: `/leads/linkedin?url=${encodeURIComponent(location.href)}`,
      });
    panel.append(
      el("p", {
        textContent: "Outto pulls every page of this search through one of your LinkedIn accounts, at a safe pace.",
      }),
      go,
    );
  }
  const person = kind === "profile" ? profileOnPage() : null;
  const people = person ? [person] : peopleOnPage();
  if (!people.length) {
    if (kind !== "search" && kind !== "sales_search")
      panel.append(
        el("p", {
          textContent: "No people on this part of the page. Scroll to load them, then open this again.",
        }),
      );
    return;
  }
  const add = el("button", {
    className: kind === "search" || kind === "sales_search" ? "alt" : "go",
    textContent: person ? `Add ${person.full_name ?? "this person"}` : `Add ${people.length} people on this page`,
  });
  add.onclick = () => void addPeople(people, picker.value(), add);
  panel.append(...picker.nodes, add);
  if (!person)
    panel.append(
      el("p", {
        className: "muted",
        textContent: "Only the people LinkedIn has loaded so far. Scroll or open “show more”, then press again.",
      }),
    );
}

fab.onclick = () => (panel.hidden ? void open() : (panel.hidden = true));
document.documentElement.append(host);
