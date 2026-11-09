/* Static demo content for CODERSTUFF HQ. Swap for CMS/API JSON later (same shape). */
window.HQ_DATA = {
  company: { name: 'CODERSTUFF', email: 'hello@coderstuff.example', phone: '+880 1700 000000', founded: 2014 },
  rooms: {
    lobby:     { name: 'Reception Area',      short: 'Reception',        icon: '🛎', color: 0x2563ff },
    tech:      { name: 'Engineering Floor',   short: 'Work Station Area', icon: '⌨', color: 0x16a34a },
    marketing: { name: 'Sales & Marketing',   short: 'Sales & Marketing', icon: '📈', color: 0xe11d63 },
    support:   { name: 'Support Center',      short: 'Support Center',    icon: '🎧', color: 0x0891b2 },
    server:    { name: 'Server Room',         short: 'Server Room',       icon: '🖥', color: 0x6d4aff },
    meeting:   { name: 'Project Studio',      short: 'Conference Room',   icon: '🚀', color: 0xf59e0b },
    ceo:       { name: 'MD / CEO Office',     short: 'MD Room',           icon: '👔', color: 0xb8860b },
    director:  { name: 'Director’s Office',   short: 'Director Room',     icon: '🧭', color: 0x0f766e },
    accounts:  { name: 'Accounts & HR',       short: 'Accounts & HR',     icon: '🗂', color: 0x9333ea }
  },
  menu: [
    { id: 'project',  icon: '🚀', label: 'I want to book a project',   room: 'meeting' },
    { id: 'support',  icon: '🛟', label: 'I need support',             room: 'support' },
    { id: 'stack',    icon: '🖥', label: 'Check your tech stack',      room: 'server' },
    { id: 'services', icon: '🧩', label: 'Know your services',         room: 'tech' },
    { id: 'ceo',      icon: '👔', label: 'Talk with the CEO',          room: 'ceo' }
  ],
  aria: { name: 'Aria', role: 'Virtual Receptionist', quote: 'Welcome to CODERSTUFF HQ! 👋' },
  staff: {
    tech: [
      { name: 'Nusrat Jahan', role: 'Head of Engineering', quote: 'Ship small, ship often.', skin: 0xe0ac86, hair: 0x1b1210, shirt: 0xffffff, tie: 0x8b1e2d, pants: 0x24262c, style: 'long', glasses: true },
      { name: 'Tanvir Hasan', role: 'Senior Full-stack Dev', quote: 'It works on my machine… and yours.', skin: 0xc68a63, hair: 0x15110e, shirt: 0xcfe3f5, tie: 0x0f766e, pants: 0x1f2a44, style: 'short' },
      { name: 'Priya Nair', role: 'Backend Engineer', quote: 'Another index, another miracle.', skin: 0xd9a37c, hair: 0x2a1a12, shirt: 0xf1f2f4, tie: 0x7c2d12, pants: 0x30323a, style: 'pony' },
      { name: 'Lucas Meyer', role: 'DevOps Engineer', quote: 'kubectl get happy-clients', skin: 0xf3cfae, hair: 0xb08040, shirt: 0xf6e3e6, tie: 0x8b1e2d, pants: 0x2a2d34, style: 'short', glasses: true },
      { name: 'Samira Khan', role: 'Mobile Developer', quote: 'Pixel-perfect on every screen.', skin: 0xb97a56, hair: 0x120c0a, shirt: 0xfaf3e0, tie: 0x0f766e, pants: 0x24262c, style: 'bun' },
      { name: 'Ken Ito', role: 'AI Engineer', quote: 'The model is only as good as the data.', skin: 0xf1c7a0, hair: 0x0c0c10, shirt: 0xe3ecf3, tie: 0x7c2d12, pants: 0x1f2a44, style: 'short' },
      { name: 'Imran Chowdhury', role: 'Frontend Developer', quote: 'Components all the way down.', skin: 0xc68a63, hair: 0x15110e, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'short' },
      { name: 'Tara Singh', role: 'QA Engineer', quote: 'If it can break, I’ll find it.', skin: 0xd9a37c, hair: 0x120c0a, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'long' },
      { name: 'Ben Carter', role: 'Cloud Engineer', quote: 'Autoscaling is my love language.', skin: 0xf3cfae, hair: 0x8a5a2a, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'short', glasses: true },
      { name: 'Mehrin Sultana', role: 'UI Engineer', quote: 'Pixels, but make it accessible.', skin: 0xe0ac86, hair: 0x1b1210, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'pony' },
      { name: 'Yusuf Ali', role: 'Data Engineer', quote: 'Garbage in, pipelines out.', skin: 0xb97a56, hair: 0x0c0c10, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'short' },
      { name: 'Nora Berg', role: 'Product Engineer', quote: 'Ship, learn, repeat.', skin: 0xf1d2b4, hair: 0xc0804a, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'bun' }
    ],
    marketing: [
      { name: 'Daniel Moreau', role: 'Head of Marketing', quote: 'Stories sell. Data proves it.', skin: 0xf0c3a0, hair: 0x4a2c1a, shirt: 0xffffff, tie: 0x8b1e2d, pants: 0x30323a, style: 'short', stand: true },
      { name: 'Aisha Rahman', role: 'SEO Strategist', quote: 'Rank first, answer best.', skin: 0xc68a63, hair: 0x120c0a, shirt: 0xcfe3f5, tie: 0x0f766e, pants: 0x2a2d34, style: 'long' },
      { name: 'Mia Chen', role: 'Brand Designer', quote: 'Kerning is a love language.', skin: 0xf1d2b4, hair: 0x201018, shirt: 0xf1f2f4, tie: 0x7c2d12, pants: 0x24262c, style: 'bun', glasses: true },
      { name: 'Omar Faruk', role: 'Performance Marketer', quote: 'ROAS up, CPA down.', skin: 0xd09a74, hair: 0x15110e, shirt: 0xf6e3e6, tie: 0x8b1e2d, pants: 0x1f2a44, style: 'short' },
      { name: 'Zoe Adams', role: 'Content Lead', quote: 'Say it simply. Say it once.', skin: 0xe9b995, hair: 0xc0804a, shirt: 0xfaf3e0, tie: 0x0f766e, pants: 0x30323a, style: 'pony' },
      { name: 'Rahim Uddin', role: 'Sales Executive', quote: 'Let’s find the right fit.', skin: 0xc68a63, hair: 0x15110e, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'short', glasses: true }
    ],
    support: [
      { name: 'Farhana Akter', role: 'Support Lead', quote: 'Every ticket is a person.', skin: 0xd09a74, hair: 0x120c0a, shirt: 0xe3ecf3, tie: 0x7c2d12, pants: 0x2a2d34, style: 'long', headset: true },
      { name: 'Jonas Weber', role: 'Support Engineer', quote: 'Have you tried turning it on?', skin: 0xf3cfae, hair: 0x7a5a30, shirt: 0xffffff, tie: 0x8b1e2d, pants: 0x24262c, style: 'short', headset: true },
      { name: 'Leila Haddad', role: 'Customer Success', quote: 'Let’s make you successful.', skin: 0xc68a63, hair: 0x15110e, shirt: 0xcfe3f5, tie: 0x0f766e, pants: 0x1f2a44, style: 'pony', headset: true },
      { name: 'Raj Patel', role: 'Support Engineer', quote: 'Fixed. Documented. Next!', skin: 0xb97a56, hair: 0x0c0c10, shirt: 0xf1f2f4, tie: 0x7c2d12, pants: 0x30323a, style: 'short', headset: true, glasses: true },
      { name: 'Sadia Islam', role: 'Support Engineer', quote: 'Ticket zero by five.', skin: 0xd09a74, hair: 0x120c0a, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'long', headset: true },
      { name: 'Chris Doyle', role: 'Support Engineer', quote: 'Logs never lie.', skin: 0xf3cfae, hair: 0x7a5a30, shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, style: 'short', headset: true }
    ],
    server: [{ name: 'Marcus Bell', role: 'Infrastructure Lead', quote: '99.99% isn’t a goal, it’s a habit.', skin: 0xb97a56, hair: 0x0c0c10, shirt: 0xf6e3e6, tie: 0x8b1e2d, pants: 0x2a2d34, style: 'bald' }],
    meeting: [
      { name: 'Elena Rossi', role: 'Project Manager', quote: 'Scope, timeline, budget — let’s align.', skin: 0xf1c7a0, hair: 0x3a2014, shirt: 0xfaf3e0, tie: 0x0f766e, pants: 0x24262c, style: 'long' },
      { name: 'Hiro Tanaka', role: 'Solutions Architect', quote: 'Draw it first, then build it.', skin: 0xf3cfae, hair: 0x0c0c10, shirt: 0xe3ecf3, tie: 0x7c2d12, pants: 0x1f2a44, style: 'short', glasses: true }
    ],
    ceo: [
      { name: 'Moin Uddin Hossen', role: 'Founder & CEO', quote: 'We build what we’d want to use.', skin: 0xc68a63, hair: 0x15110e, shirt: 0xffffff, tie: 0x8b1e2d, pants: 0x30323a, style: 'short', glasses: true },
      { name: 'Anika Das', role: 'Executive Assistant', quote: 'Let me check the calendar.', skin: 0xd9a37c, hair: 0x2a1a12, shirt: 0xcfe3f5, tie: 0x0f766e, pants: 0x2a2d34, style: 'bun' }
    ],
    director: [
      { name: 'Tahmid Rahman', role: 'Director of Operations', quote: 'Great delivery is a team sport.', skin: 0xc68a63, hair: 0x15110e, shirt: 0xffffff, tie: 0x2b2e35, pants: 0x1f2a44, style: 'short', glasses: true },
      { name: 'Farah Zaman', role: 'Operations Coordinator', quote: 'I keep the calendar honest.', skin: 0xd9a37c, hair: 0x2a1a12, shirt: 0xf6e3e6, tie: 0x8b1e2d, pants: 0x24262c, style: 'bun' }
    ],
    accounts: [
      { name: 'Nasrin Akter', role: 'Head of Accounts', quote: 'Every invoice, on time.', skin: 0xd09a74, hair: 0x120c0a, shirt: 0xffffff, tie: 0x0f766e, pants: 0x24262c, style: 'long', glasses: true },
      { name: 'Joseph Mensah', role: 'Finance Analyst', quote: 'The numbers tell the story.', skin: 0xa86b48, hair: 0x0c0c10, shirt: 0xcfe3f5, tie: 0x1b2a49, pants: 0x30323a, style: 'short' },
      { name: 'Sabina Yasmin', role: 'HR Manager', quote: 'People first, always.', skin: 0xe0ac86, hair: 0x2a1a12, shirt: 0xfaf3e0, tie: 0x7c2d12, pants: 0x2a2d34, style: 'pony' },
      { name: 'Oliver Grant', role: 'Talent Partner', quote: 'Great teams start with great hires.', skin: 0xf3cfae, hair: 0x7a5a30, shirt: 0xf1f2f4, tie: 0x3b2f6b, pants: 0x24262c, style: 'short' }
    ],
    kitchen: [
      { name: 'Tom Becker', role: 'Delivery Manager', quote: 'Coffee first, standup second.', skin: 0xf3cfae, hair: 0x8a5a2a, shirt: 0xffffff, tie: 0x8b1e2d, pants: 0x24262c, style: 'short', glasses: true }
    ],
    lobby: [
      { name: 'Sam (waiting)', role: 'Visitor', quote: 'Just here for the coffee ☕', skin: 0xf1c7a0, hair: 0x7a5a30, shirt: 0xf1f2f4, tie: 0x7c2d12, pants: 0x24262c, style: 'short' }
    ],
    hall: [
      { name: 'Kai Nguyen', role: 'Product Designer', quote: 'Off to a design review!', skin: 0xe9b995, hair: 0x120c0a, shirt: 0xf6e3e6, tie: 0x8b1e2d, pants: 0x1f2a44, style: 'short' },
      { name: 'Grace Okoro', role: 'QA Engineer', quote: 'Found a bug. Brb.', skin: 0xa86b48, hair: 0x0c0c10, shirt: 0xfaf3e0, tie: 0x0f766e, pants: 0x30323a, style: 'bun' },
      { name: 'Tom Becker', role: 'Delivery Manager', quote: 'Coffee first, standup second.', skin: 0xf3cfae, hair: 0x8a5a2a, shirt: 0xe3ecf3, tie: 0x7c2d12, pants: 0x2a2d34, style: 'short', glasses: true }
    ]
  },
  services: {
    tech: [
      { icon: '⬢', title: 'Custom Software', text: 'Web platforms, SaaS and internal tools engineered for scale and maintainability.', tags: ['React', 'Node', 'Go'], who: 1 },
      { icon: '◈', title: 'AI & Automation', text: 'LLM copilots, computer vision and workflow automation wired into your data.', tags: ['Python', 'LLMs', 'RAG'], who: 5 },
      { icon: '☁', title: 'Cloud & DevOps', text: 'AWS/GCP/Azure architecture, CI/CD, observability and cost control.', tags: ['K8s', 'Terraform'], who: 3 },
      { icon: '▣', title: 'Mobile Apps', text: 'Native-feeling iOS and Android apps with Flutter and React Native.', tags: ['Flutter', 'Swift'], who: 4 },
      { icon: '⛨', title: 'Cybersecurity', text: 'Pen-testing, secure-by-design reviews and compliance readiness.', tags: ['OWASP', 'SOC2'], who: 2 },
      { icon: '✦', title: 'UI/UX & 3D Experiences', text: 'Design systems, motion and immersive WebGL experiences like this one.', tags: ['Figma', 'Three.js'], who: 0 }
    ],
    marketing: [
      { icon: '⌕', title: 'SEO & Content', text: 'Technical SEO, topic maps and content that ranks and converts.', tags: ['SEO', 'Content'], who: 1 },
      { icon: '◎', title: 'Performance Ads', text: 'Google, Meta and LinkedIn campaigns optimised on revenue, not clicks.', tags: ['Google', 'Meta'], who: 3 },
      { icon: '❖', title: 'Branding & Identity', text: 'Naming, visual identity and brand systems that scale across channels.', tags: ['Brand', 'Guidelines'], who: 2 },
      { icon: '✉', title: 'Email & Lifecycle', text: 'Automations and lifecycle journeys that grow retention and LTV.', tags: ['CRM', 'Automation'], who: 4 },
      { icon: '▦', title: 'Analytics & CRO', text: 'Dashboards, experiments and conversion-rate optimisation.', tags: ['GA4', 'A/B'], who: 0 }
    ]
  },
  stack: [
    { id: 'frontend', name: 'Frontend', color: 0x16a34a, projects: 96, items: [['React / Next.js', 96], ['TypeScript', 94], ['Three.js / WebGL', 82], ['Tailwind / CSS', 92], ['Vue / Nuxt', 70]] },
    { id: 'backend', name: 'Backend', color: 0x0891b2, projects: 120, items: [['Node.js', 95], ['Python / Django', 90], ['Go', 78], ['Laravel / PHP', 74], ['GraphQL', 85]] },
    { id: 'mobile', name: 'Mobile', color: 0xe11d63, projects: 44, items: [['Flutter', 90], ['React Native', 86], ['Swift / iOS', 72], ['Kotlin / Android', 74]] },
    { id: 'cloud', name: 'Cloud', color: 0xf59e0b, projects: 88, items: [['AWS', 94], ['Google Cloud', 84], ['Azure', 76], ['Serverless', 82]] },
    { id: 'devops', name: 'DevOps', color: 0x6d4aff, projects: 70, items: [['Docker / Kubernetes', 92], ['Terraform', 86], ['CI/CD', 95], ['Observability', 80]] },
    { id: 'ai', name: 'AI & Data', color: 0xea580c, projects: 38, items: [['LLMs / RAG', 88], ['PyTorch', 80], ['PostgreSQL', 94], ['Kafka / Redis', 82], ['Vector DBs', 78]] }
  ],
  faq: [
    ['How fast do you respond to support tickets?', 'Critical: within 1 hour, 24/7. High: 4 hours. Normal: 1 business day.'],
    ['Do you offer maintenance plans?', 'Yes — Essential, Growth and Enterprise plans with SLAs, monitoring and monthly improvement hours.'],
    ['Can you take over a project built by another vendor?', 'Absolutely. We start with a 1-week technical audit, then stabilise and improve.'],
    ['Where is your team based?', 'Dhaka, London and Singapore — we cover time zones from Asia to the Americas.'],
    ['Do you sign NDAs?', 'Always, before any detailed discussion.']
  ],
  status: [['Client Portal', 'ok'], ['API Gateway', 'ok'], ['CI/CD Pipelines', 'ok'], ['Hosting & CDN', 'ok'], ['Email Delivery', 'warn'], ['Monitoring', 'ok']],
  projectTypes: ['Web platform', 'Mobile app', 'AI / Automation', 'Cloud migration', 'UI/UX design', 'Marketing / SEO', 'Security audit', 'Not sure yet'],
  budgets: ['$5k – $15k', '$15k – $50k', '$50k – $150k', '$150k+'],
  timelines: ['ASAP (< 1 month)', '1 – 3 months', '3 – 6 months', 'Flexible'],
  ceo: {
    welcome: 'Welcome to CODERSTUFF. We started in 2014 as three friends with a shared laptop. Today 42 engineers, designers and strategists build products for founders and enterprises on three continents. Ask me anything — I read every message.',
    stats: [['2014', 'Founded'], ['180+', 'Products shipped'], ['42', 'Team members'], ['98%', 'Client retention']],
    suggestions: ['What is your vision?', 'How does pricing work?', 'Do you take equity deals?', 'Are you hiring?'],
    qa: [
      { k: ['vision', 'mission', 'future'], a: 'Make serious software feel effortless — and a little bit magical. In 2035 we want to be the studio founders call first.' },
      { k: ['price', 'pricing', 'cost', 'budget', 'quote'], a: 'Fixed-scope projects start around $5k; product teams run on monthly retainers. Book a session in the Project Studio and we’ll quote within 48 hours.' },
      { k: ['equity', 'invest', 'partner', 'stake'], a: 'Selectively, yes — for products where we believe in the team and market. Request a meeting and pitch us.' },
      { k: ['hiring', 'job', 'career', 'join'], a: 'Always for great engineers and designers. Send a portfolio to careers@coderstuff.example.' },
      { k: ['hello', 'hi', 'hey'], a: 'Hello! Great to have you in the office. What would you like to know?' }
    ],
    fallback: 'Good question — I’d rather answer that properly. Use “Request a meeting” and I’ll personally reply within one business day.'
  },
  director: {
    welcome: 'I look after delivery and operations. If you need an enterprise engagement, a dedicated team, or a partnership conversation, this is the right desk.',
    stats: [['9', 'Delivery pods'], ['42', 'Specialists'], ['3', 'Time zones'], ['24/7', 'On-call']],
    suggestions: ['How do dedicated teams work?', 'Do you work across time zones?', 'What is your delivery process?'],
    qa: [
      { k: ['dedicated', 'team', 'pod'], a: 'A dedicated pod is 3–8 specialists (engineers, QA, design, PM) working only on your product, with weekly demos and a single point of contact.' },
      { k: ['time zone', 'timezone', 'hours'], a: 'We operate from Dhaka, London and Singapore, so there is overlap with most business hours from Asia to the Americas.' },
      { k: ['process', 'deliver', 'agile', 'sprint'], a: 'Discover → Design → Build in two-week sprints → Launch & evolve. You get a demo every week and full visibility of the board.' }
    ],
    fallback: 'Let’s talk it through properly — use “Request a meeting” and I’ll set up a call.'
  },
  careers: [
    { role: 'Senior Full-stack Engineer', team: 'Engineering', type: 'Full-time · Dhaka / Remote' },
    { role: 'UI/UX Designer', team: 'Design', type: 'Full-time · Dhaka' },
    { role: 'SEO & Content Specialist', team: 'Marketing', type: 'Full-time · Remote' },
    { role: 'Support Engineer (Night shift)', team: 'Support', type: 'Full-time · Dhaka' }
  ],
  billing: [
    ['When are invoices issued?', 'Fixed-scope projects invoice on milestones; retainers invoice on the 1st of each month. Terms are net 15 unless agreed otherwise.'],
    ['Which payment methods do you accept?', 'Bank transfer, major cards and Wise. Enterprise clients can request purchase-order billing.'],
    ['Can I get a VAT / tax invoice?', 'Yes — add your tax details in the billing request below and Accounts will issue a compliant invoice.']
  ],
  supportBot: {
    intro: 'Hi, I’m Farhana from Support. How can I help?',
    suggestions: ['Site is down', 'Billing question', 'Request a feature', 'Reset access'],
    qa: [
      { k: ['down', 'outage', 'error', '500', 'broken'], a: 'Sorry about that! I’ve flagged it as Critical and paged the on-call engineer. Please also create a ticket with the URL so we can track it.' },
      { k: ['bill', 'invoice', 'payment', 'charge'], a: 'Billing questions go to finance@coderstuff.example — or open a ticket under “Billing” and we’ll reply within 4 hours.' },
      { k: ['feature', 'request', 'idea'], a: 'Love it. Open a ticket with category “Feature request” — the product team reviews them every Friday.' },
      { k: ['reset', 'password', 'access', 'login'], a: 'I can help — open a ticket under “Access” with your work email and we’ll verify and reset within the hour.' }
    ],
    fallback: 'Got it. The quickest way is to open a ticket (first tab) — I’ll make sure it lands on the right engineer’s desk.'
  }
};
