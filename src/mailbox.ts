import { ImapFlow, type FetchMessageObject } from "imapflow";
import { simpleParser } from "mailparser";
import { createTransport } from "nodemailer";
import { kvGet, kvSet } from "./db.ts";

// The job mailbox over IMAP: a fresh address that only your applications use (SETUP.md step 10),
// signed in with an app password, never your real one. `jh mail login` saves it in kv
// `mail-login`. The mail pass (mail.ts) reads the inbox and the sent folder through withMailbox().

/** `imap` and `smtp` are hosts, with `:port` when it isn't the TLS default (993, 465). */
export type MailLogin = { email: string; password: string; imap: string; smtp: string };

/** IMAP and SMTP hosts for the common providers, by the address's domain. Anything else asks. */
const HOSTS: Record<string, { imap: string; smtp: string }> = {
  "gmail.com": { imap: "imap.gmail.com", smtp: "smtp.gmail.com" },
  "googlemail.com": { imap: "imap.gmail.com", smtp: "smtp.gmail.com" },
  "icloud.com": { imap: "imap.mail.me.com", smtp: "smtp.mail.me.com" },
  "me.com": { imap: "imap.mail.me.com", smtp: "smtp.mail.me.com" },
  "yahoo.com": { imap: "imap.mail.yahoo.com", smtp: "smtp.mail.yahoo.com" },
  "fastmail.com": { imap: "imap.fastmail.com", smtp: "smtp.fastmail.com" },
};
export const hostsFor = (email: string) => HOSTS[email.split("@")[1]?.toLowerCase() ?? ""];

export const mailLogin = () => kvGet<MailLogin>("mail-login");
export const saveMailLogin = (login: MailLogin) => kvSet("mail-login", login);

export type Message = {
  /** The Message-ID header, the same in every folder; uid-based when a message has none. */
  id: string;
  uid: number;
  /** Gmail's thread id, or the first message of the reply chain elsewhere. */
  threadId: string;
  date: string;
  /** `Name <address>` as written. */
  from: string;
  fromAddress: string;
  to: string[];
  subject: string;
  text: string;
  html: string | null;
  /** Message-IDs this one replies to (In-Reply-To and References). */
  replyTo: string[];
};

export type Mailbox = {
  login: MailLogin;
  /** Inbox messages received on or after `since` (IMAP searches by day). */
  inbox(since: Date): Promise<Message[]>;
  /** Messages you sent on or after `since`, from the folder the server marks as Sent. */
  sent(since: Date): Promise<Message[]>;
  markRead(uid: number): Promise<void>;
};

/** Messages bigger than this (big attachments) are read from their headers only. */
const MAX_SOURCE = 10 * 1024 * 1024;

/** Opens the job mailbox, runs `fn`, and always logs out. Throws when `jh mail login` hasn't run. */
export async function withMailbox<T>(fn: (box: Mailbox) => Promise<T>, login = mailLogin()): Promise<T> {
  if (!login) throw new Error("No job mailbox yet. Run: jh mail login");
  const [host = "", port = "993"] = login.imap.split(":");
  const client = new ImapFlow({ host, port: Number(port), secure: true, auth: { user: login.email, pass: login.password }, logger: false });
  await client.connect();
  const read = async (path: string, since: Date) => {
    const lock = await client.getMailboxLock(path);
    try {
      const uids = await client.search({ since }, { uid: true });
      if (!uids || !uids.length) return [];
      const sizes = await client.fetchAll(uids, { uid: true, size: true }, { uid: true });
      const small = sizes.filter((r) => (r.size ?? 0) <= MAX_SOURCE).map((r) => r.uid);
      const big = sizes.filter((r) => (r.size ?? 0) > MAX_SOURCE).map((r) => r.uid);
      const rows = [
        ...(small.length ? await client.fetchAll(small, { uid: true, threadId: true, source: true }, { uid: true }) : []),
        ...(big.length ? await client.fetchAll(big, { uid: true, threadId: true, headers: true }, { uid: true }) : []),
      ];
      return Promise.all(rows.map(toMessage));
    } finally {
      lock.release();
    }
  };
  try {
    return await fn({
      login,
      inbox: (since) => read("INBOX", since),
      async sent(since) {
        const folder = (await client.list()).find((m) => m.specialUse === "\\Sent");
        return folder ? read(folder.path, since) : [];
      },
      async markRead(uid) {
        const lock = await client.getMailboxLock("INBOX");
        try {
          await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
        } finally {
          lock.release();
        }
      },
    });
  } finally {
    await client.logout().catch(() => client.close());
  }
}

/** Checks a login works before it's saved. */
export const testLogin = (login: MailLogin) => withMailbox(async (box) => (await box.inbox(new Date())).length, login);

async function toMessage(row: FetchMessageObject): Promise<Message> {
  const mail = await simpleParser(row.source ?? row.headers ?? Buffer.alloc(0));
  const from = mail.from?.value[0];
  const to = [mail.to ?? []].flat().flatMap((a) => a.value.map((v) => v.address?.toLowerCase() ?? "")).filter(Boolean);
  // References lists the chain oldest first, so its first entry is the thread's opening message.
  const references = [mail.references ?? []].flat();
  const replyTo = [...new Set([mail.inReplyTo ?? [], references].flat())];
  const id = mail.messageId ?? `uid:${row.uid}`;
  return {
    id,
    uid: row.uid,
    threadId: row.threadId ?? references[0] ?? mail.inReplyTo ?? id,
    date: (mail.date ?? new Date()).toISOString(),
    from: mail.from?.text ?? "",
    fromAddress: from?.address?.toLowerCase() ?? "",
    to,
    subject: mail.subject ?? "",
    text: (mail.text ?? (mail.html ? mail.html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/gi, " ") : "")).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(),
    html: mail.html || null,
    replyTo,
  };
}

/** Sends a plain-text email from the job mailbox over SMTP (TLS, port 465 unless `smtp` names one). */
export async function sendMail(to: string, subject: string, text: string, login = mailLogin()) {
  if (!login) throw new Error("No job mailbox yet. Run: jh mail login");
  const [host = "", port = "465"] = login.smtp.split(":");
  const transport = createTransport({ host, port: Number(port), secure: true, auth: { user: login.email, pass: login.password } });
  await transport.sendMail({ from: `jh <${login.email}>`, to, subject, text });
}
