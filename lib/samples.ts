// Three fictional messages to try the checker with. The companies, people, numbers and addresses are invented.

export interface Sample {
  id: string;
  label: string;
  hint: string;
  text: string;
}

export const SAMPLES: Sample[] = [
  {
    id: 'obvious',
    label: 'Obvious scam',
    hint: 'Fees, a check to deposit, Telegram and ID requests',
    text: `Subject: Congratulations! Remote Data Entry Position

Hello,

I am Jessica Moore from the HR team at Northwind Parcel Co. You have been selected for our Remote Data Entry Clerk position. Pay is $45/hour, part-time from home, no experience needed. No interview required!

To begin, please message our hiring manager on Telegram (@northwind_hiring) or WhatsApp +1 555 0142 within 24 hours.

We will mail you a check to buy your home office equipment. Deposit it with mobile deposit and send the balance to our approved vendor via Zelle. There is also a $60 refundable training fee.

Please reply with a photo of your driver's license (front and back) and your bank account and routing number for direct deposit.

Regards,
Jessica Moore
northwind.parcel.hr@gmail.com`,
  },
  {
    id: 'lookalike',
    label: 'Subtle lookalike',
    hint: 'Looks professional, but the sender domain is off',
    text: `From: Daniel Ortiz <daniel.ortiz@brightwave-analytics.co>
Subject: Product Analyst opportunity at Brightwave Analytics

Hi,

I'm Daniel, a talent partner at Brightwave Analytics. Your background looks like a strong fit for our Product Analyst role (remote, $82,000–$95,000).

You can read about our team at https://www.brightwaveanalytics.com/about. The next step is a short online assessment, after which we schedule a video interview with the hiring manager.

Please complete the onboarding form here: https://bit.ly/bw-onboard-form so that we can set up your candidate profile.

Kind regards,
Daniel Ortiz
Talent Partner, Brightwave Analytics`,
  },
  {
    id: 'normal',
    label: 'Normal outreach',
    hint: 'A typical recruiter message with no requests',
    text: `Hi Sam,

I'm Priya Raman, a technical recruiter at Fernhill Robotics. I came across your work on embedded systems and wanted to see if you'd be open to a conversation about our Senior Firmware Engineer role (Austin, hybrid).

The base range is $150,000–$175,000 plus benefits. The role is posted on our careers page and on LinkedIn, so feel free to look it up there first.

If you're interested, reply with a few times that suit you for a 30-minute intro call next week. No pressure if the timing isn't right.

Best,
Priya Raman
Technical Recruiter, Fernhill Robotics`,
  },
];
