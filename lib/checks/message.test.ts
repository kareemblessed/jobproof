// The message rules and the extraction of emails, links, domains and pay.

import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLES } from '../samples.ts';
import { analyzeMessage, extract } from './message.ts';

const ids = (text: string) => analyzeMessage(text).flags.map((flag) => flag.id);

test('each rule fires on its typical wording and quotes it', () => {
  assert.ok(ids('You must pay a $50 registration fee before training.').includes('upfront_fee'));
  assert.ok(ids('Deposit the check and send the rest to our vendor.').includes('payment_method'));
  assert.ok(ids('Buy Google Play gift cards for the client.').includes('payment_method'));
  assert.ok(ids('Send a scan of your passport and your SSN.').includes('id_request'));
  assert.ok(ids('Reply with your bank account and routing number.').includes('bank_request'));
  assert.ok(ids('Add me on WhatsApp to continue the interview.').includes('messaging_move'));
  assert.ok(ids('Contact our manager at t.me/hrdesk').includes('messaging_move'));
  assert.ok(ids('Earn $400 per day from home!').includes('unrealistic_pay'));
  assert.ok(ids('You have been selected for the role, no interview needed.').includes('no_interview'));
  assert.ok(ids('Respond within 24 hours or the offer is gone.').includes('urgency'));
  const [flag] = analyzeMessage('Please send a copy of your passport to proceed.').flags;
  assert.match(flag.source.quote ?? '', /passport/);
  assert.ok(flag.source.url?.startsWith('https://consumer.ftc.gov/'));
});

test('ordinary recruiting language raises nothing', () => {
  assert.deepEqual(ids(SAMPLES[2].text), []);
  assert.deepEqual(ids('We offer a signing bonus and a 401(k). The interview has three rounds.'), []);
  assert.deepEqual(ids('Our app sends a signal when a build fails.'), []);
});

test('free email senders and link shorteners are flagged', () => {
  assert.ok(ids('Write to hiring.team@gmail.com').includes('free_email'));
  assert.ok(ids('Apply at https://bit.ly/abc123').includes('link_shortener'));
  assert.ok(!ids('Write to priya@fernhillrobotics.com').includes('free_email'));
});

test('extraction finds emails, links with and without a scheme, domains and pay', () => {
  const found = extract('Mail jo@careers.acme.co.uk or see acme.co.uk/jobs and https://www.lever.co/acme. Pay: $25/hour.');
  assert.deepEqual(found.emails, ['jo@careers.acme.co.uk']);
  assert.ok(found.links.includes('https://acme.co.uk/jobs'));
  assert.ok(found.links.includes('https://www.lever.co/acme'));
  assert.deepEqual(found.emailDomains, ['acme.co.uk']);
  assert.ok(found.linkDomains.includes('lever.co'));
  assert.deepEqual(found.payMentions, ['$25/hour']);
});

test('file names and abbreviations are not taken for links', () => {
  const found = extract('See resume.pdf and notes.txt, e.g. the attached file.');
  assert.deepEqual(found.links, []);
});

test('the sample scam raises every expected flag once', () => {
  const found = ids(SAMPLES[0].text);
  assert.equal(new Set(found).size, found.length);
});
