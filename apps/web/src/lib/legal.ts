import { PRODUCT } from '@rswim/contracts';

/**
 * Facts shared by the legal pages (/terms, /privacy, /dpa), so the three never disagree.
 * Drafts written 2026-12-03 for a lawyer's review; change a fact here once, and move LEGAL_UPDATED.
 */
export const LEGAL_UPDATED_HE = 'עודכן לאחרונה: 28 בדצמבר 2026';
export const LEGAL_UPDATED_EN = 'Last updated: December 28, 2026';

/**
 * Who runs the platform. Fill in the registered name, company or dealer number and address once they are known;
 * an empty field is simply left out of the pages (no placeholder is ever shown).
 */
export const OPERATOR = {
  name: 'איתן פלס',
  registrationNumber: '021665773',
  address: 'ההדרים 131, אבן יהודה',
} as const;

/** The privacy protection officer named in the policy and the DPA (Pit, 2026-12-03). */
export const PRIVACY_OFFICER_HE = 'איתן פלס';
export const PRIVACY_OFFICER_EN = 'Eitan Pelles';

/** "Aqua Swim (Name, no. 123, Address)" or just "Aqua Swim" while the details are empty. */
export function operatorLine(): string {
  const parts = [
    OPERATOR.name,
    OPERATOR.registrationNumber && `עוסק מורשה ${OPERATOR.registrationNumber}`,
    OPERATOR.address,
  ]
    .filter(Boolean)
    .join(', ');
  return parts ? `${PRODUCT.name} (${parts})` : PRODUCT.name;
}

export const LEGAL_EMAIL = PRODUCT.supportEmail;

/** The providers that run part of the service (sub-processors). Hebrew. */
export const SUBPROCESSORS_HE = [
  'Supabase: מסד נתונים, התחברות ואחסון קבצים. אזור אירלנד (האיחוד האירופי).',
  'Vercel: אירוח האתר.',
  'Railway: אירוח השרת שמריץ משימות ברקע.',
  'Inngest: תזמון והרצה של משימות ברקע (תזכורות, סיכומים).',
  'Meta (WhatsApp Business Platform): שליחה וקבלה של הודעות וואטסאפ, כשהעסק חיבר מספר.',
  'Anthropic (Claude): עיבוד הודעות וניסוח תשובות בעוזר האוטומטי ובעוזר של בעל העסק, כשהעסק הפעיל אותם. לפי תנאי Anthropic לשימוש מסחרי, התוכן לא משמש לאימון מודלים.',
  'Resend: שליחת אימיילים מהמערכת.',
  'Twilio: שליחת קודי כניסה ב-SMS, כשהאפשרות פעילה.',
  'Apple ו-Google: התראות (push) לאפליקציה.',
  'Sentry: דיווח על תקלות טכניות.',
  'Microsoft Clarity: מדידת השימוש בדף הבית הציבורי, בטופס תיאום השיחה ובטופס ההרשמה בלבד.',
  'GoHighLevel: היומן שלנו, שבו נקבעות שיחות עם מי שמבקש שיחה בדף המכירה.',
  'חברת הסליקה וחברת הקבלות שהעסק בחר (למשל Grow, Cardcom, Tranzila, PayPlus, SUMIT, Morning), ו-GoHighLevel אם העסק חיבר אותו. ספקים אלה נבחרים ומחוברים על ידי העסק, בחשבון שלו.',
];

/** The same list in English. */
export const SUBPROCESSORS_EN = [
  'Supabase: database, sign-in and file storage. Ireland region (European Union).',
  'Vercel: website hosting.',
  'Railway: hosting of the server that runs background jobs.',
  'Inngest: scheduling and running background jobs (reminders, summaries).',
  'Meta (WhatsApp Business Platform): sending and receiving WhatsApp messages, when the business connected a number.',
  "Anthropic (Claude): reading messages and drafting answers in the automatic assistant and the owner's assistant, when the business turned them on. Under Anthropic's commercial terms the content is not used to train models.",
  'Resend: emails sent by the system.',
  'Twilio: sign-in codes by SMS, when that option is on.',
  'Apple and Google: push notifications to the app.',
  'Sentry: technical error reports.',
  'Microsoft Clarity: usage measurement on the public home page, the call request form and the sign-up form only.',
  'GoHighLevel: our calendar, where calls with people who ask for one on the sales page are booked.',
  'The payment and receipt providers the business chose (for example Grow, Cardcom, Tranzila, PayPlus, SUMIT, Morning), and GoHighLevel if the business connected it. The business chooses and connects these, in its own account.',
];

/**
 * How long each kind of data is kept (approved by Pit 2026-12-03; a lawyer's review still pending).
 * "Last activity" is the last lesson, dive, payment or message of that person with that business.
 * Not enforced by code yet: the deletion job is item 12 of the fix plan.
 */
export const RETENTION_HE = [
  'הצהרות בריאות, כתבי ויתור, טפסי ביטוח, חתימות ודיווחי אירועים: 7 שנים מהפעילות האחרונה, ועל קטין עד שימלאו לו 25 לפחות (תקופת ההתיישנות של תביעה מתחילה ממלאת 18). נשמרים מוגבלים לבעלים ולמשרד.',
  'חיובים, תשלומים, קבלות וחשבוניות: 7 שנים מסוף שנת המס שבה נוצרו, כדרישת דיני המס.',
  'פרטי לקוח, שיבוצים, נוכחות, הסעות ומנויים: 3 שנים מהפעילות האחרונה.',
  'הודעות וואטסאפ, SMS ואימייל, ושיחות עם העוזר האוטומטי: שנתיים מיום ההודעה.',
  'פניות (לידים) שלא הפכו ללקוחות: שנה מהפנייה האחרונה.',
  'תעודות וקבצים שהועלו (למשל תעודת צלילה): כל עוד האדם פעיל בעסק, ועוד שנה.',
  'יומן פעולות ויומני גישה: שנתיים, כנדרש בתקנות אבטחת מידע.',
  'דיווחי תקלות טכניות: 90 יום.',
  'גיבויים: מתחלפים, ונמחקים תוך 30 יום לכל היותר.',
  'עסק שסיים את המנוי: המידע נשמר 60 יום כדי שאפשר יהיה לחזור או לייצא אותו, ואז נמחק תוך 30 יום נוספים (חוץ מרשומות החיוב של המנוי עצמו, שנשמרות 7 שנים).',
  'מידע שנדרש לבירור תלונה, תביעה או אירוע אבטחה נשמר עד סיום הבירור, גם אם התקופה שלו עברה.',
];

export const RETENTION_EN = [
  'Health declarations, waivers, insurance forms, signatures and incident reports: 7 years from the last activity, and for a minor at least until they turn 25 (the limitation period of a claim starts at 18). Access is limited to the owner and the office.',
  'Charges, payments, receipts and invoices: 7 years from the end of the tax year they belong to, as tax law requires.',
  'Customer details, groups, attendance, transport and passes: 3 years from the last activity.',
  'WhatsApp, SMS and email messages, and conversations with the automatic assistant: 2 years from the message.',
  'Enquiries (leads) that did not become customers: 1 year from the last contact.',
  'Certificates and uploaded files (for example a diving card): while the person is active with the business, and one more year.',
  'Activity and access logs: 2 years, as the data security regulations require.',
  'Technical error reports: 90 days.',
  'Backups: rotating, deleted within 30 days at most.',
  "A business that ended its subscription: its data is kept 60 days so it can come back or export it, then deleted within 30 more days (except the subscription's own billing records, kept 7 years).",
  'Data needed to handle a complaint, a claim or a security incident is kept until that is resolved, even past its period.',
];
