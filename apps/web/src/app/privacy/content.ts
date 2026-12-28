import { PRODUCT } from '@rswim/contracts';
import type { LegalDoc } from '@/components/legal-doc';
import {
  LEGAL_EMAIL as email,
  PRIVACY_OFFICER_EN,
  PRIVACY_OFFICER_HE,
  LEGAL_UPDATED_EN,
  LEGAL_UPDATED_HE,
  RETENTION_EN,
  RETENTION_HE,
  SUBPROCESSORS_EN,
  SUBPROCESSORS_HE,
  operatorLine,
} from '@/lib/legal';

/**
 * The public privacy policy (Meta needs its URL to publish the WhatsApp app; the stores need one too).
 * It says only what the system actually does. Draft of 2026-12-03 under Amendment 13 of the Privacy Protection Law,
 * for a lawyer's review before wide launch; change it here, in both languages, and move the date in lib/legal.ts.
 */
export const HE: LegalDoc = {
  id: 'he',
  lang: 'he',
  dir: 'rtl',
  title: `מדיניות פרטיות: ${PRODUCT.name}`,
  updated: LEGAL_UPDATED_HE,
  intro: [
    `${PRODUCT.name} היא מערכת לניהול בתי ספר לשחייה ומועדוני צלילה (להלן "העסק"). העסק משתמש במערכת כדי לנהל את הלקוחות שלו: משפחות, תלמידים וצוללים. המערכת זמינה באתר ${PRODUCT.domain} ובאפליקציה, ומופעלת על ידי ${operatorLine()} (להלן "אנחנו").`,
    'העמוד הזה מסביר איזה מידע נשמר במערכת, למה, איפה, כמה זמן, עם מי הוא משותף ואילו זכויות יש לכם. הוא חל על כל מי שמשתמש במערכת: בעלי עסקים, צוות, הורים, תלמידים וצוללים.',
  ],
  sections: [
    {
      title: '1. מי אחראי על המידע',
      items: [
        'המידע על הלקוחות של עסק (משפחות, תלמידים, צוללים, הודעות, טפסים ותשלומים) שייך לעסק. העסק הוא בעל השליטה במאגר שלו, והוא מחליט מה לאסוף ולמה. אנחנו "מחזיק" במובן חוק הגנת הפרטיות: אנחנו מפעילים את המערכת עבור העסק, לפי הוראותיו ולפי הסכם עיבוד המידע שבינינו (/dpa), ולא משתמשים במידע לשום מטרה אחרת.',
        'אנחנו בעלי השליטה רק במידע שלנו: החשבונות של בעלי העסקים והצוות, החיוב על המנוי של העסק, פניות אלינו ונתוני אבטחה ותפעול של המערכת.',
        'לכן, בקשה על תיק שעסק מחזיק עליכם עדיף להפנות לעסק עצמו. אם תפנו אלינו, נעביר אותה לעסק ונעזור לו לטפל בה.',
      ],
    },
    {
      title: '2. איזה מידע נשמר',
      items: [
        'בעלי עסקים וצוות: שם, טלפון, אימייל, תפקיד ופרטי התחברות. לבעלי עסקים גם פרטי החשבונית של המנוי.',
        'מי שמבקש שיחה איתנו בדף המכירה: שם, טלפון ושם בית הספר (אם נכתב), כדי לחזור אליו לגבי המערכת. את מועד השיחה בוחרים ביומן שלנו ב-GoHighLevel, ששומר את הפרטים ואת המועד.',
        'הורים, תלמידים וצוללים: שמות, טלפון, אימייל, שמות ותאריכי לידה של ילדים, שיבוץ לקבוצות ושיעורים, נוכחות, הסעות, מנויים וכרטיסיות.',
        'כסף: חיובים, תשלומים וקבלות. התשלום עצמו עובר בדף של חברת הסליקה שהעסק בחר, ואנחנו לא מקבלים ולא שומרים מספרי כרטיסי אשראי. מספר תעודת זהות של משלם, כשנדרש לקבלה, נשמר מוצפן.',
        'טפסים ומסמכים שהעסק מבקש: הצהרות בריאות, כתבי ויתור, ביטוח, חתימות ותעודות (למשל תעודת צלילה), ודיווחי אירועים. קבצים נשמרים באחסון פרטי.',
        'הודעות: הודעות וואטסאפ, SMS ואימייל שהוחלפו בין הלקוח לעסק דרך המערכת.',
        'נתונים טכניים: רישום פעולות במערכת (מי שינה מה ומתי), נתוני התחברות ודיווחי תקלות.',
      ],
    },
    {
      title: '3. מידע רגיש ומידע על ילדים',
      items: [
        'הצהרות בריאות ומידע רפואי הם "מידע בעל רגישות מיוחדת". הם נאספים רק כשהעסק מבקש אותם לבטיחות הפעילות (למשל לפני צלילה), נראים רק לבעלים ולמשרד של אותו עסק, ולא משמשים לשום דבר אחר.',
        'מידע על ילדים נכנס למערכת על ידי ההורה או על ידי העסק, לצורך השיעורים בלבד. ילדים לא נרשמים למערכת בעצמם, וההורה הוא שמאשר את מסירת המידע עליהם.',
        'אנחנו לא בונים פרופילים פרסומיים, לא מוכרים מידע ולא משתמשים במידע על ילדים או במידע רפואי לשום מטרה מסחרית.',
      ],
    },
    {
      title: '4. וואטסאפ ועוזר אוטומטי (בינה מלאכותית)',
      paragraphs: [
        'עסק יכול לחבר למערכת את מספר הוואטסאפ העסקי שלו דרך WhatsApp Business Platform של Meta. הודעות שנשלחות למספר הזה מגיעות למערכת ונשמרות בשיחות של אותו עסק בלבד, כדי שהעסק יוכל לענות, לקבוע שיעורים, לשלוח תזכורות, קישורי תשלום וקבלות. הודעות יזומות נשלחות רק בתבניות ש-Meta אישרה.',
        'אם העסק הפעיל זאת, עוזר אוטומטי מבוסס בינה מלאכותית עונה בשם העסק ומבצע פעולות לפי ההרשאות שהעסק קבע (למשל קביעת שיעור או שליחת קישור תשלום). פעולות שהעסק סימן כדורשות אישור מחכות לאישור של איש צוות. איש צוות יכול להשתלט על שיחה בכל רגע, ואז העוזר שותק. מי שכותב לעסק יכול לבקש בכל עת לדבר עם אדם.',
        'ההודעות עוברות לעיבוד אצל Anthropic רק כדי לנסח את התשובה, ולא משמשות לאימון מודלים. העוזר לא עונה לאנשי קשר שבעל העסק סימן כפרטיים.',
      ],
    },
    {
      title: '5. למה משתמשים במידע',
      items: [
        'כדי להפעיל את השירות שהעסק נותן לכם: לוח שיעורים, נוכחות, הרשמה, חיובים, קבלות, תזכורות ותשובות להודעות.',
        'כדי להראות לבעל העסק תמונת מצב, התראות וסיכומים על העסק שלו.',
        'כדי לגבות מהעסק את המנוי ולתת לו תמיכה.',
        'כדי לאבטח את המערכת, לאתר תקלות ולתקן אותן, ולעמוד בדרישות החוק.',
      ],
      paragraphs: [
        'אין חובה חוקית למסור את המידע. עם זאת, בלי פרטי קשר, שיבוץ ותשלום העסק לא יוכל לתת את השירות, ובלי הצהרת בריאות שהעסק דורש ייתכן שלא תוכלו להשתתף בפעילות.',
      ],
    },
    {
      title: '6. עם מי המידע משותף',
      paragraphs: [
        'אנחנו לא מוכרים מידע אישי ולא מעבירים אותו לעסקים אחרים. כל עסק רואה רק את המידע שלו. המידע עובר רק לספקים שמפעילים חלק מהשירות, רק במידה הדרושה לכך, ובהסכם שמחייב אותם לשמור עליו:',
      ],
      items: [
        ...SUBPROCESSORS_HE,
        'גורם מוסמך על פי דין (למשל צו של בית משפט), ורק במידה שהחוק מחייב.',
      ],
    },
    {
      title: '7. איפה המידע נשמר ואיך הוא מוגן',
      items: [
        'מסד הנתונים, ההתחברות והקבצים נמצאים ב-Supabase, באזור אירלנד שבאיחוד האירופי, שהוא יעד מאושר להעברת מידע מישראל. חלק מהספקים ברשימה פועלים בארצות הברית, ומקבלים רק את המידע הדרוש לפעולה שלהם.',
        'כל עסק רואה רק את המידע שלו, וכל משתמש רואה רק מה שהתפקיד שלו מתיר (בעלים, משרד, מדריך, הורה). ההפרדה נאכפת במסד הנתונים עצמו.',
        'שדות רגישים מוצפנים במפתח נפרד לכל עסק. התקשורת מוצפנת (HTTPS). כל שינוי במערכת נרשם ביומן פעולות.',
        'צוות התמיכה שלנו נכנס לחשבון של עסק רק כדי לעזור לו, לביקור מוגבל של עד שעה, עם אימות דו-שלבי. כל ביקור נרשם, ובעל העסק רואה במערכת מתי היה ביקור.',
        'אם יקרה אירוע אבטחה חמור, נודיע לעסק ולרשות להגנת הפרטיות כנדרש בחוק, ונפעל להגביל את הנזק.',
      ],
    },
    {
      title: '8. כמה זמן המידע נשמר',
      paragraphs: [
        'המידע נשמר רק כל עוד הוא דרוש. אלה תקופות ברירת המחדל. "פעילות אחרונה" היא השיעור, הצלילה, התשלום או ההודעה האחרונים של אותו אדם באותו עסק:',
      ],
      items: RETENTION_HE,
    },
    {
      title: '9. הזכויות שלכם',
      items: [
        'לעיין במידע שנשמר עליכם, ולבקש לתקן מידע שגוי, לא שלם או לא מעודכן.',
        'לבקש למחוק מידע שכבר לא נדרש, ולהתנגד לקבלת הודעות שיווקיות (בכל הודעה כזו יש דרך להסיר את עצמכם).',
        'למחוק את החשבון שלכם בעצמכם באפליקציה, בעמוד "החשבון שלי". המחיקה מסירה את ההתחברות ואת השיוך לעסקים. התיק שהעסק מחזיק עליכם נשאר אצלו לפי תקופות השמירה, כי לחלק מהמידע (למשל קבלות) יש חובת שמירה בחוק.',
        `כדי לממש זכות: פנו לעסק, או כתבו לנו ל-${email}. נענה תוך 30 יום. אם לא נענו לכם, אפשר לפנות לרשות להגנת הפרטיות.`,
      ],
    },
    {
      title: '10. עוגיות ומעקב',
      paragraphs: [
        'בתוך המערכת (אחרי התחברות) יש רק עוגיות הדרושות כדי שתישארו מחוברים ושהמערכת תעבוד. אין שם כלי פרסום, פיקסלים של רשתות חברתיות או מעקב בין אתרים.',
        'בדף הבית הציבורי, בטופס תיאום השיחה ובטופס ההרשמה לבעלי עסקים אנחנו משתמשים ב-Microsoft Clarity כדי להבין איך מבקרים משתמשים בדף (גלילה, לחיצות, היכן עוזבים) ולשפר אותו. Clarity שומר עוגיות משלו ומסתיר את מה שמקלידים בשדות. הוא לא פועל במסכים שאחרי ההתחברות. ההצהרה של Microsoft: https://privacy.microsoft.com/privacystatement',
      ],
    },
    {
      title: '11. שינויים ויצירת קשר',
      paragraphs: [
        'אם נשנה את המדיניות, נעדכן את העמוד הזה ואת התאריך שבראשו. על שינוי מהותי נודיע לבעלי העסקים מראש.',
        `לשאלות, לבקשות ולפניות בנושא פרטיות, כולל פנייה לממונה על הגנת הפרטיות שלנו, ${PRIVACY_OFFICER_HE}: ${email}.`,
      ],
    },
  ],
};

export const EN: LegalDoc = {
  id: 'en',
  lang: 'en',
  dir: 'ltr',
  title: `Privacy policy: ${PRODUCT.name}`,
  updated: LEGAL_UPDATED_EN,
  intro: [
    `${PRODUCT.name} is a system for running swim schools and dive clubs (each a "business"). A business uses it to manage its customers: families, students and divers. It runs on ${PRODUCT.domain} and in the app. The Hebrew version above is the binding one.`,
    'This page explains what the system keeps, why, where, for how long, who it is shared with and what your rights are. It applies to everyone who uses the system: business owners, staff, parents, students and divers.',
  ],
  sections: [
    {
      title: '1. Who is responsible for the data',
      items: [
        'A business\'s customer data (families, students, divers, messages, forms and payments) belongs to that business. The business controls its database and decides what to collect and why. We are a "holder" (processor) under the Israeli Privacy Protection Law: we run the system on the business\'s behalf, under its instructions and our data processing agreement (/dpa), and use the data for nothing else.',
        "We control only our own data: the accounts of business owners and staff, billing for the business's subscription, enquiries to us, and security and operations data of the system.",
        'So a request about the file a business keeps on you is best sent to that business. If you write to us, we pass it on and help the business handle it.',
      ],
    },
    {
      title: '2. What we keep',
      items: [
        "Business owners and staff: name, phone, email, role and sign-in details; for owners, the subscription's invoice details.",
        'People who ask for a call with us on the sales page: name, phone and school name (if given), to get back to them about the system. The time of the call is picked in our GoHighLevel calendar, which keeps these details and the time.',
        "Parents, students and divers: names, phone, email, children's names and birth dates, groups and lessons, attendance, transport, passes and punch cards.",
        "Money: charges, payments and receipts. Payments go through the payment page of the processor the business chose; we never receive or store card numbers. A payer's ID number, when a receipt requires it, is stored encrypted.",
        'Forms and documents the business asks for: health declarations, waivers, insurance, signatures, certificates (for example a diving card) and incident reports. Files are kept in private storage.',
        'Messages: WhatsApp, SMS and email messages exchanged between a customer and the business through the system.',
        'Technical data: an activity log (who changed what, and when), sign-in data and error reports.',
      ],
    },
    {
      title: "3. Sensitive data and children's data",
      items: [
        "Health declarations and medical information are data of special sensitivity. They are collected only when a business asks for them for safety (for example before a dive), are visible only to that business's owner and office, and are used for nothing else.",
        'Information about children is entered by a parent or by the business, for the lessons only. Children do not sign up themselves; the parent approves giving their details.',
        "We do not build advertising profiles, sell data, or use children's or medical data for any commercial purpose.",
      ],
    },
    {
      title: '4. WhatsApp and the automatic assistant (AI)',
      paragraphs: [
        "A business can connect its own WhatsApp Business number through Meta's WhatsApp Business Platform. Messages sent to that number reach the system and are kept in that business's conversations only, so the business can answer, book lessons and send reminders, payment links and receipts. Messages the business starts use templates approved by Meta.",
        'If the business turns it on, an AI assistant answers on its behalf and takes actions within the permissions the business set (for example booking a lesson or sending a payment link). Actions the business marked as needing approval wait for a staff member. A staff member can take over a conversation at any time, and the assistant then stays silent. Anyone writing to the business can ask to speak to a person.',
        'Messages go to Anthropic only to draft the answer and are not used to train models. The assistant does not answer contacts the owner marked as personal.',
      ],
    },
    {
      title: '5. Why we use it',
      items: [
        'To run the service the business gives you: schedule, attendance, sign-up, billing, receipts, reminders and answers to messages.',
        'To show the business owner an overview, alerts and summaries of their own business.',
        'To bill the business for its subscription and support it.',
        'To secure the system, find and fix errors, and meet legal requirements.',
      ],
      paragraphs: [
        'You are under no legal obligation to give the data. Without contact, booking and payment details, however, the business cannot provide the service, and without a health declaration the business requires you may not be able to take part.',
      ],
    },
    {
      title: '6. Who it is shared with',
      paragraphs: [
        'We do not sell personal data or pass it to other businesses. Each business sees only its own data. Data goes only to providers that run part of the service, only as far as needed, under an agreement that obliges them to protect it:',
      ],
      items: [
        ...SUBPROCESSORS_EN,
        'A competent authority under law (for example a court order), only as far as the law requires.',
      ],
    },
    {
      title: '7. Where it is kept and how it is protected',
      items: [
        'The database, sign-in and files run on Supabase, in the Ireland region of the European Union, an approved destination for data from Israel. Some providers on the list operate in the United States and receive only the data their task needs.',
        'Each business sees only its own data, and each user sees only what their role allows (owner, office, instructor, parent). The database itself enforces this.',
        'Sensitive fields are encrypted with a separate key for each business. Traffic is encrypted (HTTPS). Every change is recorded in an activity log.',
        "Our support team enters a business's account only to help it, for a limited visit of up to an hour, with two-step verification. Every visit is logged, and the owner sees in the system when one took place.",
        'If a severe security incident happens, we notify the business and the Privacy Protection Authority as the law requires, and act to limit the harm.',
      ],
    },
    {
      title: '8. How long it is kept',
      paragraphs: [
        'Data is kept only as long as it is needed. These are the default periods. "Last activity" is the last lesson, dive, payment or message of that person with that business:',
      ],
      items: RETENTION_EN,
    },
    {
      title: '9. Your rights',
      items: [
        'To see the data kept about you, and ask to correct data that is wrong, incomplete or out of date.',
        'To ask to delete data no longer needed, and to refuse marketing messages (each such message tells you how to opt out).',
        'To delete your account yourself in the app, on the "My account" page. This removes the sign-in and the links to businesses. The file a business keeps about you stays with it for its retention period, because some of it (for example receipts) must be kept by law.',
        `To use a right, contact the business, or write to us at ${email}. We answer within 30 days. If we did not, you may turn to the Israeli Privacy Protection Authority.`,
      ],
    },
    {
      title: '10. Cookies and tracking',
      paragraphs: [
        'Inside the system (after signing in) there are only the cookies needed to keep you signed in and to work. There are no advertising tools, social-network pixels or cross-site tracking there.',
        "On the public home page, the call request form and the sign-up form for business owners we use Microsoft Clarity to understand how visitors use the page (scrolling, clicks, where they leave) and improve it. Clarity sets its own cookies and masks what is typed into fields. It does not run on any screen after signing in. Microsoft's statement: https://privacy.microsoft.com/privacystatement",
      ],
    },
    {
      title: '11. Changes and contact',
      paragraphs: [
        'If this policy changes, we update this page and the date at its top. Business owners are told in advance of a material change.',
        `Questions, requests and privacy enquiries, including to our privacy protection officer, ${PRIVACY_OFFICER_EN}: ${email}. The operator is ${PRIVACY_OFFICER_EN} (licensed dealer 021665773), 131 HaHadarim St., Even Yehuda, Israel.`,
      ],
    },
  ],
};
