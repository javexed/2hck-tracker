// Amazon as a provider: email through SES (API v2) and texts through AWS End
// User Messaging (SMS and Voice v2). Requests are signed here (Signature
// Version 4) so that no SDK is needed.
import { createHash, createHmac } from 'node:crypto'
import type { Fetch, Outcome } from './sender.js'

export interface Amazon { accessKeyId: string; secret: string; region: string; fromEmail: string; fromName: string; replyTo: string; smsFrom: string; smsIn?: string }

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s, 'utf8').digest()

/** The headers of a signed request: host, date, content hash and authorization. */
export function sign(a: Pick<Amazon, 'accessKeyId' | 'secret' | 'region'>, service: string, method: string, host: string, path: string, headers: Record<string, string>, body: string, now = new Date()): Record<string, string> {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '') // 20270102T030405Z
  const date = stamp.slice(0, 8)
  const all: Record<string, string> = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim()])), host, 'x-amz-date': stamp, 'x-amz-content-sha256': sha(body) }
  const names = Object.keys(all).sort()
  const canonical = [method, path, '', ...names.map((n) => `${n}:${all[n]}`), '', names.join(';'), sha(body)].join('\n')
  const scope = `${date}/${a.region}/${service}/aws4_request`
  const key = hmac(hmac(hmac(hmac(`AWS4${a.secret}`, date), a.region), service), 'aws4_request')
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', stamp, scope, sha(canonical)].join('\n'), 'utf8').digest('hex')
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${a.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` }
}

const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 300)
async function call(a: Amazon, service: string, host: string, method: string, path: string, headers: Record<string, string>, body: string, f: Fetch): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const r = await f(`https://${host}${path}`, { method, headers: sign(a, service, method, host, path, headers, body), ...(method === 'GET' ? {} : { body }), signal: AbortSignal.timeout(20_000) })
  return { ok: r.ok, status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}
const why = (j: Record<string, unknown>, status: number) => short(String(j.message ?? j.Message ?? j.__type ?? status))
const failed = (name: string, status: number, j: Record<string, unknown>): Outcome => ({ ok: false, id: '', detail: `${name}: ${why(j, status)}`, again: status === 429 || status >= 500 || /Throttl/i.test(String(j.__type ?? '')) })
const unreached = (e: unknown): Outcome => ({ ok: false, id: '', detail: `could not reach the provider: ${short(e instanceof Error ? e.message : String(e))}`, again: true })
const ses = (a: Amazon) => `email.${a.region}.amazonaws.com`
const sms = (a: Amazon) => `sms-voice.${a.region}.amazonaws.com`

export async function sendEmailAmazon(a: Amazon, m: { to: string; subject: string; body: string; html?: string; attachmentName?: string; attachment?: string }, f: Fetch = fetch): Promise<Outcome> {
  try {
    const body = JSON.stringify({
      FromEmailAddress: a.fromName ? `"${a.fromName.replace(/["\\]/g, '')}" <${a.fromEmail}>` : a.fromEmail,
      Destination: { ToAddresses: [m.to] },
      ...(a.replyTo ? { ReplyToAddresses: [a.replyTo] } : {}),
      Content: { Simple: {
        Subject: { Data: m.subject, Charset: 'UTF-8' }, Body: { Text: { Data: m.body, Charset: 'UTF-8' }, ...(m.html ? { Html: { Data: m.html, Charset: 'UTF-8' } } : {}) },
        ...(m.attachment && m.attachmentName ? { Attachments: [{ FileName: m.attachmentName, RawContent: Buffer.from(m.attachment, 'utf8').toString('base64'), ContentType: 'text/calendar', ContentDisposition: 'ATTACHMENT', ContentTransferEncoding: 'BASE64' }] } : {}),
      } },
    })
    const r = await call(a, 'ses', ses(a), 'POST', '/v2/email/outbound-emails', { 'content-type': 'application/json' }, body, f)
    return r.ok && r.json.MessageId ? { ok: true, id: String(r.json.MessageId), detail: '', again: false } : failed('Amazon SES', r.status, r.json)
  } catch (e) {
    return unreached(e)
  }
}

const rpc = (a: Amazon, action: string, input: object, f: Fetch) =>
  call(a, 'sms-voice', sms(a), 'POST', '/', { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': `PinpointSMSVoiceV2.${action}` }, JSON.stringify(input), f)

export async function sendSmsAmazon(a: Amazon, to: string, text: string, f: Fetch = fetch): Promise<Outcome> {
  try {
    const r = await rpc(a, 'SendTextMessage', { DestinationPhoneNumber: to, OriginationIdentity: a.smsFrom, MessageBody: text, MessageType: 'TRANSACTIONAL' }, f)
    return r.ok && r.json.MessageId ? { ok: true, id: String(r.json.MessageId), detail: '', again: false } : failed('Amazon', r.status, r.json)
  } catch (e) {
    return unreached(e)
  }
}

/** Do the saved details work? Asks Amazon about the account, sends nothing. */
export async function checkAmazon(a: Amazon, f: Fetch = fetch): Promise<Outcome> {
  try {
    const parts: string[] = []
    let ok = true
    if (a.fromEmail) {
      const r = await call(a, 'ses', ses(a), 'GET', '/v2/email/account', {}, '', f)
      if (!r.ok) return failed('Amazon SES', r.status, r.json)
      if (r.json.SendingEnabled === false) ok = false
      parts.push(r.json.SendingEnabled === false ? 'Email: Amazon has paused sending for this account.'
        : r.json.ProductionAccessEnabled ? 'Email: ready.' : 'Email: the account is in the SES sandbox, so mail only reaches addresses verified in Amazon. Ask Amazon for production access.')
    }
    if (a.smsFrom) {
      const r = await rpc(a, 'DescribeAccountAttributes', {}, f)
      if (!r.ok) return failed('Amazon texts', r.status, r.json)
      const tier = (r.json.AccountAttributes as { Name?: string; Value?: string }[] | undefined)?.find((x) => x.Name === 'ACCOUNT_TIER')?.Value ?? ''
      parts.push(/sandbox/i.test(tier) ? 'Texts: the account is in the SMS sandbox, so texts only reach numbers verified in Amazon.' : 'Texts: ready.')
    }
    return { ok, id: '', detail: parts.join(' ') || 'Nothing to check: fill in an email address or a number to send from.', again: false }
  } catch (e) {
    return unreached(e)
  }
}

// Texts that came in. Amazon puts each reply on a queue (SQS) of the project; the
// tracker asks the queue, so nothing has to reach the tracker from outside.
export interface TextIn { from: string; body: string; id: string; handle: string; /** how many times the queue has handed it over */ tries: number }
export const queueOk = (url: string) => /^https:\/\/sqs\.[a-z0-9-]+\.amazonaws\.com\/\d{12}\/[\w-]{1,80}$/.test(url)
const queue = (a: Amazon, action: string, input: object, f: Fetch) =>
  call(a, 'sqs', new URL(a.smsIn!).host, 'POST', '/', { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': `AmazonSQS.${action}` }, JSON.stringify({ QueueUrl: a.smsIn, ...input }), f)

/** Up to ten waiting texts; waits a few seconds for one when the queue is empty. Throws when the queue cannot be read. */
export async function textsIn(a: Amazon, f: Fetch = fetch, waitSeconds = 10): Promise<TextIn[]> {
  if (!a.smsIn || !queueOk(a.smsIn)) return []
  const r = await queue(a, 'ReceiveMessage', { MaxNumberOfMessages: 10, WaitTimeSeconds: waitSeconds, AttributeNames: ['ApproximateReceiveCount'] }, f)
  if (!r.ok) throw new Error(`Amazon queue: ${why(r.json, r.status)}`)
  return ((r.json.Messages ?? []) as { MessageId?: string; ReceiptHandle?: string; Body?: string; Attributes?: { ApproximateReceiveCount?: string } }[]).map((m) => {
    let j: Record<string, unknown> = {}
    try { j = JSON.parse(m.Body ?? '{}') as Record<string, unknown> } catch { /* not a text: taken off the queue unread */ }
    // Straight from Amazon, or wrapped by the topic when "raw delivery" is off.
    if (typeof j.Message === 'string') try { j = JSON.parse(j.Message) as Record<string, unknown> } catch { /* as above */ }
    return { from: String(j.originationNumber ?? ''), body: String(j.messageBody ?? ''), id: String(j.inboundMessageId ?? m.MessageId ?? ''), handle: m.ReceiptHandle ?? '', tries: Number(m.Attributes?.ApproximateReceiveCount) || 1 }
  })
}
export async function textDone(a: Amazon, handle: string, f: Fetch = fetch): Promise<void> {
  const r = await queue(a, 'DeleteMessage', { ReceiptHandle: handle }, f)
  if (!r.ok) throw new Error(`Amazon queue: ${why(r.json, r.status)}`)
}
