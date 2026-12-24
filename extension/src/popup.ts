import { send, type Me } from "./messages";

/** The toolbar popup: Outto sign-in, the workspace, and connecting this browser's LinkedIn account. */

type Status =
  | { signedIn: false; base: string }
  | {
      signedIn: true;
      base: string;
      keepSenderId: string | null;
      linkedin: boolean;
      me: Me;
    };
type ConnectOut = { status: "connected"; senderId: string } | { status: "checkpoint"; requestId: string; type: string; help: string };

const app = document.getElementById("app")!;
const wsLabel = document.getElementById("ws")!;

type Props = Record<string, unknown> & { style?: string };
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...kids: (Node | string | null | false | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { style, ...rest } = props;
  Object.assign(el, rest);
  if (style) el.setAttribute("style", style);
  for (const k of kids) if (k) el.append(k);
  return el;
}

function message(text: string) {
  document.querySelector(".msg")?.remove();
  app.append(h("p", { className: "msg", textContent: text }));
}

async function act(btn: HTMLButtonElement, fn: () => Promise<void>) {
  btn.disabled = true;
  try {
    await fn();
  } catch (err) {
    message(err instanceof Error ? err.message : "Something went wrong.");
  } finally {
    btn.disabled = false;
  }
}

const STATUS: Record<string, string> = {
  ok: "Connected",
  needs_reauth: "Reconnect",
  connecting: "Connecting",
  paused: "Paused",
  parked: "Parked",
};

function signedOut(base: string) {
  wsLabel.textContent = "";
  const url = h("input", {
    value: base,
    placeholder: "https://app.example.com",
  });
  const save = h("button", { className: "secondary", textContent: "Save" });
  const signIn = h("button", { textContent: "Sign in to Outto" });
  save.onclick = () => act(save, async () => (await send({ type: "setBase", base: url.value }), render()));
  signIn.onclick = () => act(signIn, async () => (await send({ type: "signIn" }), render()));
  app.replaceChildren(
    h("p", {}, "Connect your LinkedIn account to Outto and add people from LinkedIn pages to your lists."),
    signIn,
    h("p", { className: "muted small" }, "If Outto signs you in with an email link, open the link, then press Sign in again."),
    h("h2", { textContent: "Outto address" }),
    h("div", { className: "row" }, url, save),
  );
}

function checkpoint(out: Extract<ConnectOut, { status: "checkpoint" }>) {
  const needsCode = /^(2FA|OTP)$/i.test(out.type);
  const code = h("input", {
    placeholder: "Code from LinkedIn",
    inputMode: "numeric",
  });
  const go = h("button", { textContent: needsCode ? "Send code" : "Check" });
  go.onclick = () =>
    act(go, async () => {
      const next = await send<ConnectOut>({
        type: "continue",
        requestId: out.requestId,
        code: needsCode ? code.value : undefined,
      });
      if (next.status === "connected") return (await send({ type: "keep", senderId: next.senderId }), render("Connected."));
      message(next.help);
    });
  app.replaceChildren(h("p", { textContent: out.help }), needsCode ? h("div", { className: "row" }, code, go) : go);
}

function signedIn(s: Extract<Status, { signedIn: true }>, note?: string) {
  const { me } = s;
  wsLabel.textContent = me.workspace.name;
  const list = h("ul");
  for (const x of me.senders) {
    const kept = s.keepSenderId === x.id;
    const li = h(
      "li",
      {},
      h(
        "span",
        {},
        x.name ?? x.handle ?? "LinkedIn account",
        kept
          ? h("span", {
              className: "muted small",
              textContent: " · this browser",
            })
          : null,
      ),
    );
    const badge = h("span", {
      className: `badge${x.status === "needs_reauth" ? " bad" : ""}`,
      textContent: STATUS[x.status] ?? x.status,
    });
    li.append(badge);
    if (x.status === "needs_reauth" && s.linkedin) {
      const re = h("button", {
        className: "secondary",
        textContent: "Reconnect",
      });
      re.onclick = () => act(re, async () => handleConnect(await send<ConnectOut>({ type: "connect", senderId: x.id })));
      li.append(re);
    }
    list.append(li);
  }
  const connect = h("button", {
    textContent: "Connect this browser's LinkedIn",
  });
  connect.disabled = !s.linkedin || me.can_connect !== true;
  connect.onclick = () => act(connect, async () => handleConnect(await send<ConnectOut>({ type: "connect" })));
  const keep = h("input", {
    type: "checkbox",
    checked: !!s.keepSenderId,
    disabled: !s.keepSenderId,
  });
  keep.onchange = () =>
    act(
      connect,
      async () => (
        await send({
          type: "keep",
          senderId: keep.checked ? s.keepSenderId : null,
        }),
        render()
      ),
    );
  const out = h("button", { className: "secondary", textContent: "Sign out" });
  out.onclick = () => act(out, async () => (await send({ type: "signOut" }), render()));
  const open = h("a", { href: "#", textContent: "Open Outto" });
  open.onclick = (e) => (e.preventDefault(), void send({ type: "openOutto", path: "/home" }));

  app.replaceChildren(
    ...(
      [
        h("p", { className: "muted small" }, `Signed in as ${me.user.name}. `, open),
        h("h2", { textContent: "LinkedIn accounts" }),
        me.senders.length
          ? list
          : h("p", {
              className: "muted",
              textContent: "None in this workspace yet.",
            }),
        h("div", { className: "row", style: "margin-top:8px" }, connect),
        !s.linkedin
          ? h("p", {
              className: "muted small",
              textContent: "Sign in to LinkedIn in this browser to connect it.",
            })
          : null,
        typeof me.can_connect === "string" ? h("p", { className: "muted small", textContent: me.can_connect }) : null,
        s.keepSenderId
          ? h("label", { className: "check" }, keep, "Keep it connected: refresh the session from this browser when LinkedIn ends it")
          : null,
        h(
          "p",
          { className: "muted small" },
          "Using LinkedIn yourself in this browser can end the session Outto uses. Prefer a browser profile you don't browse LinkedIn in.",
        ),
        h("h2", { textContent: "Add leads" }),
        h("p", {
          className: "muted small",
          textContent: "On a LinkedIn profile, search, post, event or group page, use the Outto button at the bottom right.",
        }),
        h("div", { className: "row", style: "margin-top:10px" }, out),
      ] as (HTMLElement | null)[]
    ).filter((n): n is HTMLElement => n !== null),
  );
  if (note) message(note);
}

async function handleConnect(out: ConnectOut) {
  if (out.status === "checkpoint") return checkpoint(out);
  await render("Connected. Outto will refresh this account's session from this browser if LinkedIn ends it.");
}

async function render(note?: string) {
  try {
    const s = await send<Status>({ type: "status" });
    if (s.signedIn) signedIn(s, note);
    else signedOut(s.base);
  } catch (err) {
    app.replaceChildren(
      h("p", {
        className: "msg",
        textContent: err instanceof Error ? err.message : "Couldn't reach Outto.",
      }),
    );
  }
}

void render();
