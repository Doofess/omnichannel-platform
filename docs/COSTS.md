# Historical cost estimates and provider comparisons

> Pilot client scope update: earlier public/member website and web app proposals in this document are revised by D146. D145 specifies iOS/Android for every role and pilot-only Windows Electron for all four staff roles; the API host remains without member UI. Historical proposal/source wording below is preserved.

These are archived estimates from the original conversation, not newly verified current quotes or commitments. Preserve their assumptions and internal inconsistencies; verify prices and plan suitability before purchase. The 500–1,000 users were not clarified as registered users, monthly visitors, or businesses. Larger-platform budgets appear in M012.

## M001

`````text
You said:
What is the cost of an appointment app that needs a database, a domain and something like vercel
`````

## M002

`````text
ChatGPT said:

For a typical appointment booking web app (for a barber, salon, clinic, personal trainer, etc.), you can run the entire application for approximately $10–$30/month when starting out.

Assuming you're building it yourself using Next.js + Vercel + Supabase, here's what the costs look like.

Estimated monthly costs

Service

	

Free / starter

	

Production




Hosting (Vercel)

	

$0

	

$20/month




Database (Supabase)

	

$0

	

$25/month




Domain (.com)

	

~$1–$2/month

	

~$1–$2/month




SSL certificate

	

Free

	

Free




Authentication

	

Free tier

	

Often included




Total

	

~$1–$2/month

	

~$46–$47/month

The domain is typically billed annually, and paid hosting/database plans aren't necessarily needed immediately.

What I'd recommend

For a real appointment booking app, I'd budget for three stages:

Development / testing

Free hosting and database

$0–$2/mo

Small business launch

Vercel Pro + free Supabase

$21/mo

Established production app

Vercel Pro + Supabase Pro

$46/mo

These estimates exclude taxes, usage overages and optional services. Vercel's free Hobby plan is intended for personal, non-commercial use, so I'd use Pro for a commercial booking app. 
Vercel
+2

Other potential expenses

Email confirmations: Often free at low volumes.

SMS or WhatsApp reminders: Additional per-message costs.

Online payments: Payment processing fees.

Backups and monitoring: May require paid services.

One important question

Are you building:

An appointment app for one business (e.g. a barber shop)
A SaaS platform where multiple businesses each manage their own appointments
Estimate my app's costs

The difference matters because a single-business app can be extremely cheap, while a multi-business SaaS has different scaling and infrastructure requirements.
`````

## M003

`````text
You said:
Estimate infrastructure costs for an appointment booking app serving one business, including database, hosting, domain and scaling.
`````

## M004

`````text
ChatGPT said:
Infrastructure cost for a single-business appointment app

For a booking system serving one barber shop, salon, clinic, or similar business, I'd recommend Next.js + Vercel + Supabase + a custom domain.

The infrastructure is relatively inexpensive because appointment bookings require very little computing power and database storage.

1. Monthly infrastructure estimate

Service

	

Starter

	

Paid production




Vercel hosting

	

$0*

	

$20




Supabase PostgreSQL database

	

$0

	

$25




Domain (.com)

	

~$1.25

	

~$1.25




SSL certificate

	

$0

	

$0




Authentication

	

$0

	

$0




Monthly total

	

~$1.25

	

~$46.25




Annual total

	

~$15

	

~$555

*Vercel Hobby is restricted to personal, non-commercial use. For a commercial deployment, budget for a suitable paid plan. Figures are approximate USD list prices before taxes and usage overages.

A good initial production configuration is Vercel Pro + Supabase Free, approximately $21.25/month including the domain, provided your usage fits Supabase's free limits.

2. Scaling costs as the business grows

For one business, scaling is usually not expensive. The following estimates assume efficient database queries, no video hosting, and normal booking traffic.

Monthly bookings

	

Approx. visitors/month

	

Estimated infrastructure/month




100

	

500

	

$21–$47




500

	

2,000

	

$21–$47




1,000

	

5,000

	

$21–$47




5,000

	

20,000

	

$46–$65




10,000

	

40,000

	

$46–$100+

These are planning estimates, not provider quotes. Even 10,000 bookings are unlikely to create significant database storage costs by themselves. Images, traffic, database compute, and inefficient queries are more likely to increase the bill.

Supabase Pro currently includes 8 GB of database storage, 250 GB of egress, and daily backups with seven-day retention. 
Supabase
+1

3. Architecture I'd use

Customers + Business Owner

Booking website and admin dashboard

Next.js on Vercel

Frontend, API routes, booking logic

Supabase

PostgreSQL, authentication, availability, appointments

Custom domain + HTTPS

You don't need a dedicated VPS, Kubernetes, Redis, or microservices for a single-business appointment app.

The important engineering work is preventing double bookings, handling time zones, enforcing database access rules, and managing cancellations reliably.

4. Interactive cost calculator
Vercel hosting
Hobby — $0 (non-commercial only)
Pro — $20/month
Supabase database
Free — $0/month
Pro — $25/month
Domain cost per year

$15

Other monthly services

$0

Email, SMS, monitoring, etc.

Estimated monthly

$21.25

Estimated yearly

$255.00
Copy estimate
5. What I'd actually choose

For a business accepting real customer appointments, I'd start with Vercel Pro and Supabase Pro if reliability and automatic backups are important. That costs roughly $555/year, including a $15 domain.

If the budget is tight, Vercel Pro plus Supabase Free can work initially, but free Supabase projects may pause after low activity and don't provide the same backup protections. 
Supabase Docs
+1

One question that could change the estimate significantly: Will the app send customers appointment reminders through WhatsApp, SMS, or email, or will it only manage bookings?
`````

## M005

`````text
You said:
I’m going to start pretty small. Say 500-1000 users
`````

## M006

`````text
ChatGPT said:

For 500–1,000 users, your appointment booking app will be very inexpensive to run. You don't need powerful servers or an expensive database.

I'd start with Vercel Pro + Supabase Free.

Your estimated costs

Service

	

Monthly cost




Vercel Pro (hosting)

	

$20




Supabase Free (database)

	

$0




Domain (.com)

	

~$1.25




SSL certificate

	

$0




Authentication

	

$0




Total

	

~$21.25/month

Estimated annual infrastructure cost

$255
Before taxes, overages, and optional services such as SMS or email delivery.
Can Supabase Free handle 1,000 users?

Yes, very comfortably for a typical booking app.

Resource

	

Supabase Free allowance




Database storage

	

500 MB




Monthly active users (Auth)

	

50,000




File storage

	

1 GB




Database

	

PostgreSQL

For 1,000 customers, even if each makes multiple appointments per month, your booking records will probably consume only a few megabytes of database space.

What about scaling?

500–1,000 users

$21/mo

1,000–5,000 users

$21–$46/mo

5,000–10,000 users

$46–$75/mo

Illustrative budgets, not fixed user-count pricing. Actual usage and paid add-ons determine costs.

One consideration: Supabase Free projects can pause after inactivity and don't have production-grade backup coverage. For a business that depends on its appointments, upgrading Supabase to Pro ($25/month) is worth considering.

One thing I want to clarify

When you say 500–1,000 users, do you mean:

500–1,000 customers registered to book appointments at one business
500–1,000 visitors using the website each month
500–1,000 different businesses using the platform
Continue

That distinction matters much more for your costs than the number of appointment records.
`````

## M007

`````text
You said:
Supabase is the cheapest?
`````

## M008

`````text
ChatGPT said:

No, Supabase isn't necessarily the cheapest database, but it's one of the best options for a small appointment booking app.

For your expected 500–1,000 users, several databases can cost $0/month.

The difference is what you get for free and how much work you need to do yourself.

Database comparison (October 2026)

Database

	

Free storage

	

Built-in authentication

	

Free plan




Supabase

	

500 MB

	

Yes

	

$0




Neon

	

1 GB

	

Available separately

	

$0




Cloudflare D1

	

500 MB per database

	

No

	

$0




Turso

	

5 GB

	

No

	

$0

Free-tier storage and pricing from provider documentation. 
Supabase
+3
My recommendation for your app

Supabase: Best for getting started quickly. Includes PostgreSQL, authentication, APIs, and file storage.

Neon: Great if you want PostgreSQL and prefer implementing authentication and backend logic yourself.

Cloudflare D1: Potentially very inexpensive for a lightweight SQLite-based app, but requires more setup.

For your 500–1,000 users, I'd still choose Supabase Free. Its 500 MB database limit should be plenty for appointment records, and you avoid paying for a separate authentication service.

The biggest downside is that Supabase Free projects can pause after one week of inactivity. 
Supabase

One question: Are you planning to use Next.js with Prisma or Drizzle, or would you rather use Supabase directly for authentication and database access? That will help determine whether Supabase or Neon is a better fit.
`````

## M009

`````text
You said:
What about firebase ? Whos better and also google cloudd aws or azure
`````

## M010

`````text
ChatGPT said:

For your appointment booking app with 500–1,000 users, I'd choose Supabase or Firebase, rather than building directly on AWS, Google Cloud, or Azure.

All five are capable of running your app, but they differ in pricing, complexity, and database design.

The important distinction is that Firebase and Supabase are managed backend platforms, while AWS, Google Cloud, and Azure offer much broader infrastructure services.

1. Which is better for your app?

Platform

	

Database

	

Complexity

	

My verdict




Supabase

	

PostgreSQL

	

Low

	

Best overall




Firebase

	

Firestore (NoSQL)

	

Low

	

Best for realtime/mobile




Google Cloud

	

Cloud SQL, Firestore

	

Medium–High

	

Good for advanced scaling




AWS

	

RDS, DynamoDB

	

High

	

Powerful, more setup




Microsoft Azure

	

Azure SQL, PostgreSQL

	

High

	

Good for Microsoft ecosystems

For appointments, PostgreSQL is particularly useful because you'll have relationships between customers, staff, services, availability, and bookings. It also supports database constraints and transactions that help prevent double bookings.

Firebase can do this too, but its document-oriented Firestore model may require more careful data modeling for complex scheduling queries.

2. Firebase vs Supabase: actual free-tier limits

Feature

	

Firebase Firestore

	

Supabase




Free database storage

	

1 GiB

	

500 MB




Authentication

	

Free for typical email login

	

Free




Free usage

	

50K reads/day, 20K writes/day

	

5 GB egress/month




Database type

	

NoSQL

	

SQL




Automatic project pausing

	

No equivalent inactivity pause

	

Yes, on Free




Pricing after free tier

	

Usage-based

	

Pro starts at $25/mo

Sources: 
Firebase pricing
 and 
Supabase billing
. 
Firebase
+1

Firebase may actually be cheaper for your small app, particularly because its free tier doesn't have Supabase's inactivity-pausing behavior.

3. Could you run everything on Firebase for free?

Yes, potentially.

Firebase Hosting

Website + SSL

$0

Cloud Firestore

Bookings, customers, availability

$0

Firebase Authentication

Email/password login

$0

Custom domain
~$15/year

Estimated monthly

~$1.25
Assumes a static or client-rendered web app, usage within Firebase's free quotas, no paid functions or SMS, and a $15/year domain. A server-rendered Next.js deployment may have additional costs.

Firebase Hosting includes free custom-domain support and SSL, so you may not need Vercel at all. 
Firebase

4. What about AWS, Google Cloud, and Azure?

All three have serverless products that can be economical at your scale. But their managed SQL databases, networking, and operational setup can make the total cost higher or less predictable.

For 1,000 users, I wouldn't introduce that complexity unless you need a specific cloud service. Firebase is already part of Google's cloud ecosystem, so choosing Firebase doesn't prevent you from using Google Cloud later.

5. My final choice

Firebase — lowest-cost simple launch

Choose it if you want a lightweight booking website with customer accounts, a calendar, and an admin dashboard, and want to minimize your initial hosting bill.

Supabase — my preferred database design

Choose it if you're building with Next.js and want relational tables, SQL queries, transactional bookings, and more complex availability management.

For your project, I'd lean toward Supabase for maintainability, but Firebase for minimizing costs.

One question: Are you building the app in Next.js/React, or are you also planning an iOS/Android mobile app? That would affect my recommendation quite a bit.
`````
