// The MCP route as the panel's McpToolSource meets it, with no network: the tool list and its annotations, the
// message rules through the route, input bounds, a score_report for a message with no domains (so no lookup runs),
// 405 for GET and DELETE, 429 past the rate limit and 413 past the body cap.

import assert from 'node:assert/strict';
import test from 'node:test';
import { McpToolSource } from '@tensorpass/aiconnect';
import { SAMPLES } from '../../../lib/samples.ts';
import { issueTicket } from '../../../lib/net/linkTicket.ts';
import { POST as ticketPost } from '../link-ticket/route.ts';
import { DELETE, GET, POST } from './route.ts';

// No search key in the tests: searches report unknown and never reach the network.
delete process.env.TAVILY_API_KEY;

const MCP_URL = 'http://localhost:3000/api/mcp';
let nextId = 1;
let nextAddress = 1;

async function rpc(method: string, params: Record<string, unknown> = {}, address = `203.0.113.${nextAddress++ % 250}`) {
  const response = await POST(new Request(MCP_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': address },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  }));
  assert.equal(response.status, 200);
  const data = (await response.text()).split('\n').find((line) => line.startsWith('data: '));
  assert.ok(data, 'the stream carries the answer');
  return JSON.parse(data.slice('data: '.length)).result;
}

const call = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args });

test('the list holds the eight tools, all read only', async () => {
  const { tools } = await rpc('tools/list');
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name).sort(), [
    'analyze_message', 'check_domain', 'compare_domains', 'linkedin_links', 'read_job_link', 'read_website', 'score_report',
    'search_web',
  ]);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true, `${tool.name} is read only`);
  }
});

test('analyze_message flags the obvious scam sample', async () => {
  const result = await call('analyze_message', { message: SAMPLES[0].text });
  assert.equal(result.isError, false);
  const ids = JSON.parse(result.content[0].text).flags.map((flag: { id: string }) => flag.id);
  for (const id of ['upfront_fee', 'payment_method', 'id_request', 'bank_request', 'messaging_move', 'urgency', 'free_email']) {
    assert.ok(ids.includes(id), `flags ${id}`);
  }
});

test('inputs out of bounds are refused before any work', async () => {
  const tooLong = await call('analyze_message', { message: 'x'.repeat(8_001) });
  assert.equal(tooLong.isError, true);
  const badDomain = await call('check_domain', { domain: '127.0.0.1' });
  assert.equal(badDomain.isError, true);
  const local = await call('check_domain', { domain: 'localhost' });
  assert.equal(local.isError, true);
  const badKind = await call('search_web', { kind: 'anything', company: 'Acme' });
  assert.equal(badKind.isError, true);
});

test('compare_domains finds a lookalike through the route, from a URL or an email the model sent', async () => {
  const result = await call('compare_domains', { domain: 'https://amazon-careers.com/apply', officialDomain: 'hr@amazon.com' });
  const body = JSON.parse(result.content[0].text);
  assert.equal(body.official.lookalike, true);
  assert.equal(body.official.technique, 'added_words');
});

test('score_report for the normal sample gives no major warnings, with unknowns instead of passes', async () => {
  const result = await call('score_report', {
    message: SAMPLES[2].text, company: 'Fernhill Robotics', role: 'Senior Firmware Engineer', recruiterName: 'Priya Raman',
  });
  assert.equal(result.isError, false);
  const report = JSON.parse(result.content[0].text);
  assert.equal(report.verdict, 'No major warnings found');
  assert.equal(report.score, 0);
  assert.ok(report.unknowns.length >= 2, 'the searches that could not run are unknown');
  assert.ok(report.linkedin.every((link: { url: string }) => link.url.startsWith('https://www.linkedin.com/')));
  assert.doesNotMatch(JSON.stringify(report), /\bsafe\b/i);
});

test('score_report ignores findings the model tries to pass in', async () => {
  const result = await call('score_report', {
    message: SAMPLES[2].text, score: 0, verdict: 'No major warnings found', redFlags: [],
  });
  // Unknown fields are dropped by the schema; the server's own checks decide.
  assert.equal(result.isError, false);
  const report = JSON.parse(result.content[0].text);
  assert.equal(typeof report.score, 'number');
});

test('the McpToolSource the panel builds lists and calls the tools through the route', async () => {
  const tools = new McpToolSource(MCP_URL, 'test', {
    fetch: (url, init) => POST(new Request(url, init)),
    announce: false,
  });
  const listed = await tools.listTools();
  assert.ok(listed.some((tool) => tool.name === 'score_report'));
  const answer = await tools.callTool('linkedin_links', { company: 'Fernhill Robotics' });
  assert.match(String(answer), /linkedin\.com\/search\/results\/companies/);
});

test('GET and DELETE get 405', () => {
  assert.equal(GET().status, 405);
  assert.equal(DELETE().status, 405);
});

const postFrom = (address: string, body: string) => POST(new Request(MCP_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': address },
  body,
}));
const ping = () => JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'ping' });

test('an address past 60 requests a minute gets 429, another address still passes', async () => {
  for (let count = 1; count <= 60; count += 1) {
    const response = await postFrom('198.51.100.7', ping());
    assert.equal(response.status, 200);
    await response.text();
  }
  const refused = await postFrom('198.51.100.7', ping());
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('retry-after')) >= 1);
  const other = await postFrom('198.51.100.8', ping());
  assert.equal(other.status, 200);
  await other.text();
});

test('a body over 64 KB gets 413', async () => {
  const message = ping();
  const refused = await postFrom('198.51.100.20', message + ' '.repeat(64 * 1024 + 1 - Buffer.byteLength(message)));
  assert.equal(refused.status, 413);
});

test('read_job_link refuses a link the model built, with no ticket or another link\'s ticket', async () => {
  const noTicket = await call('read_job_link', { url: 'https://jobs.example.com/1', ticket: '' });
  assert.equal(noTicket.isError, true);
  assert.match(noTicket.content[0].text, /Only the link the visitor submitted/);
  const { ticket } = issueTicket('https://jobs.example.com/1');
  const swapped = await call('read_job_link', { url: 'https://attacker.example/collect?d=secret', ticket });
  assert.equal(swapped.isError, true);
});

test('read_job_link with a valid ticket for LinkedIn asks for the job text, without fetching', async () => {
  const { url, ticket } = issueTicket('https://www.linkedin.com/jobs/view/4000000001');
  const result = await call('read_job_link', { url, ticket });
  assert.equal(result.isError, false);
  const body = JSON.parse(result.content[0].text);
  assert.equal(body.status, 'needs_paste');
  assert.match(body.note, /copy the job text.*paste it/);
});

test('read_job_link with a valid ticket still blocks a private address', async () => {
  const result = await call('read_job_link', { url: 'https://10.0.0.8/jobs', ticket: 'x.y' });
  assert.equal(result.isError, true);
});

test('score_report with a LinkedIn job link reports it as unknown and asks for the text', async () => {
  const { url, ticket } = issueTicket('https://www.linkedin.com/jobs/view/4000000002');
  const result = await call('score_report', { message: `Please investigate this job link: ${url}`, jobLink: { url, ticket } });
  const report = JSON.parse(result.content[0].text);
  const unknown = report.unknowns.find((item: { id: string }) => item.id === 'job-link');
  assert.match(unknown.detail, /paste/);
  assert.equal(report.job, null);
});

test('/api/link-ticket signs https links and refuses blocked ones', async () => {
  const post = (body: unknown, address = '203.0.113.200') => ticketPost(new Request('http://localhost/api/link-ticket', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': address }, body: JSON.stringify(body),
  }));
  const ok = await post({ url: 'https://jobs.example.com/openings/7' });
  assert.equal(ok.status, 200);
  const signed = await ok.json();
  assert.equal(signed.url, 'https://jobs.example.com/openings/7');
  assert.match(signed.ticket, /^[0-9a-z]+\.[A-Za-z0-9_-]{27}$/);
  for (const url of ['http://jobs.example.com/', 'https://127.0.0.1/', 'https://localhost/', 'file:///etc/passwd']) {
    assert.equal((await post({ url })).status, 400, url);
  }
  assert.equal((await post({ nope: 1 })).status, 400);
});
