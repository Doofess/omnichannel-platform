import type { Form } from '@omni/booking-domain';
import type { en } from './catalog.en.js';

export type StringKey = keyof typeof en;
export type HeEntry = string | Record<Form, string>;

/** Masculine, feminine, slash. */
const g = (masculine: string, feminine: string, slash: string): Record<Form, string> => ({
  masculine,
  feminine,
  slash,
});

// "verbatim" = wording from docs/pilot/SCREEN_JOURNEYS.md; everything else is "// draft copy".
export const he: Record<StringKey, HeEntry> = {
  'common.retry': g('נסה שוב', 'נסי שוב', 'נסה/י שוב'), // draft copy
  'common.cancel': 'ביטול', // draft copy
  'common.continue': 'המשך', // draft copy
  'common.back': 'חזרה', // draft copy
  'common.loading': 'טוען…', // draft copy
  'common.networkError': g(
    'אין חיבור. בדוק את החיבור לאינטרנט ונסה שוב.',
    'אין חיבור. בדקי את החיבור לאינטרנט ונסי שוב.',
    'אין חיבור. בדוק/י את החיבור לאינטרנט ונסה/י שוב.',
  ), // draft copy
  'common.unexpectedError': g('משהו השתבש. נסה שוב.', 'משהו השתבש. נסי שוב.', 'משהו השתבש. נסה/י שוב.'), // draft copy
  'common.tryAgainIn': g(
    'נסה שוב בעוד {seconds} שניות',
    'נסי שוב בעוד {seconds} שניות',
    'נסה/י שוב בעוד {seconds} שניות',
  ), // draft copy

  'signIn.title': 'כניסה', // verbatim (S-01 title)
  'signIn.google': 'המשך עם Google', // verbatim
  'signIn.apple': 'המשך עם Apple', // verbatim
  'signIn.emailPassword': 'כניסה עם אימייל וסיסמה', // verbatim
  'signIn.signUp': 'הרשמה', // verbatim
  'signIn.email': 'אימייל', // draft copy
  'signIn.password': 'סיסמה', // draft copy
  'signIn.submit': 'כניסה', // draft copy
  'signIn.forgotPassword': 'שכחת סיסמה?', // draft copy
  'signIn.resetSent': 'אם האימייל רשום אצלנו, שלחנו אליו קישור לאיפוס הסיסמה.', // draft copy
  'signIn.checkEmail': g(
    'שלחנו הודעת אימות אל {email}. פתח אותה ואז היכנס.',
    'שלחנו הודעת אימות אל {email}. פתחי אותה ואז היכנסי.',
    'שלחנו הודעת אימות אל {email}. פתח/י אותה ואז היכנס/י.',
  ), // draft copy
  'signIn.wrongCredentials': 'האימייל או הסיסמה שגויים.', // draft copy
  'signIn.enterEmail': g('הזן קודם את כתובת האימייל.', 'הזיני קודם את כתובת האימייל.', 'הזן/י קודם את כתובת האימייל.'), // draft copy
  'signIn.emailNotConfirmed': 'כתובת האימייל עדיין לא אומתה. כדאי לבדוק בתיבת הדואר.', // draft copy

  'formOfAddress.title': 'איך לפנות אליך?', // verbatim (S-08 title)
  'formOfAddress.subtitle': 'זה רק קובע את הניסוח בעברית. אף אחד אחר לא רואה את זה, ואפשר לשנות בהמשך בחשבון.', // draft copy
  'formOfAddress.masculine': 'לשון זכר', // verbatim
  'formOfAddress.feminine': 'לשון נקבה', // verbatim
  'formOfAddress.preferNotToSay': 'מעדיף/ה לא לציין', // verbatim

  'phone.title': 'אימות מספר טלפון', // verbatim (S-02 title)
  'phone.field': 'מספר טלפון', // draft copy
  'phone.send': 'שליחת קוד בוואטסאפ', // draft copy
  'phone.codeSentTo': 'שלחנו קוד בוואטסאפ אל {phone}', // verbatim (number replaced by placeholder)
  'phone.neutral': 'אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? כתבו לנו בוואטסאפ', // verbatim (D181 proposed copy)
  'phone.codeField': 'קוד', // draft copy
  'phone.verify': 'אימות', // draft copy
  'phone.resend': 'שליחה חוזרת', // verbatim
  'phone.changeNumber': 'שינוי מספר', // verbatim
  'phone.deskInstead': 'לא קיבלת קוד? אימות בדלפק', // draft copy
  'phone.wrongCode': g(
    'הקוד שגוי. בדוק אותו ונסה שוב.',
    'הקוד שגוי. בדקי אותו ונסי שוב.',
    'הקוד שגוי. בדוק/י אותו ונסה/י שוב.',
  ), // draft copy
  'phone.checkFailed': g(
    'לא הצלחנו לבדוק את הקוד. בקש קוד חדש.',
    'לא הצלחנו לבדוק את הקוד. בקשי קוד חדש.',
    'לא הצלחנו לבדוק את הקוד. בקש/י קוד חדש.',
  ), // draft copy

  'pending.title': 'החשבון ממתין לאישור', // verbatim (S-03 title)
  'pending.body': g(
    'המספר שלך עדיין לא רשום בסניף. פנה לקבלה כדי להשלים את ההרשמה.',
    'המספר שלך עדיין לא רשום בסניף. פני לקבלה כדי להשלים את ההרשמה.',
    'המספר שלך עדיין לא רשום בסניף. פנה/י לקבלה כדי להשלים את ההרשמה.',
  ), // verbatim (slash form is the SCREEN_JOURNEYS text; masculine/feminine derived per brief)
  'pending.whatsapp': 'שליחת הודעה לסניף בוואטסאפ', // verbatim
  'pending.checkAgain': 'בדיקה חוזרת', // verbatim
  'pending.stillPending': 'המספר שלך עדיין לא רשום.', // draft copy

  'deskPending.title': 'אימות בקבלה', // draft copy
  'deskPending.reference': 'מספר הבקשה שלך', // draft copy
  'deskPending.body': 'הציגו את המסך הזה בקבלה. איש צוות יבדוק תעודה מזהה ואת מספר הבקשה.', // draft copy (plural, form-neutral)
  'deskPending.checkAgain': 'בדיקה חוזרת', // draft copy
  'deskPending.declined': g('הקבלה דחתה את הבקשה. אפשר לבקש שוב בקבלה.', 'הקבלה דחתה את הבקשה. אפשר לבקש שוב בקבלה.', 'הקבלה דחתה את הבקשה. אפשר לבקש שוב בקבלה.'),
  'deskPending.useCode': 'ניסיון חוזר עם קוד בוואטסאפ', // draft copy

  'desk.open': 'ממתינים לאישור', // draft copy
  'desk.title': 'ממתינים לאישור', // draft copy
  'desk.empty': 'אף אחד לא ממתין לאישור.', // draft copy
  'desk.noName': 'לא הוזן שם',
  'desk.noMatch': 'לא נמצאו מנוי או איש צוות עם הטלפון הזה', // draft copy
  'desk.staffBadge': 'צוות', // draft copy
  'desk.approve': 'אישור', // draft copy
  'desk.decline': 'דחייה', // draft copy
  'desk.confirmApprove': 'לאשר את {name}? יש לבדוק תעודה מזהה ושבמסך מופיע {reference}.', // draft copy
  'desk.confirmDecline': 'לדחות את הבקשה?', // draft copy

  'tabs.home': 'בית', // verbatim (M-01 title)
  'tabs.inbox': 'התראות', // verbatim (S-05 title)
  'tabs.account': 'חשבון', // verbatim (S-06 title)

  'home.placeholder.member': 'מסכי קביעת האימונים למתאמנים יגיעו בגרסה הבאה.', // draft copy
  'home.placeholder.trainer': 'מסכי המאמן יגיעו בגרסה הבאה.', // draft copy
  'home.placeholder.consultant': 'מסכי היועץ יגיעו בגרסה הבאה.', // draft copy
  'home.placeholder.receptionist': 'מסכי הקבלה יגיעו בגרסה הבאה.', // draft copy
  'home.placeholder.manager': 'מסכי המנהל יגיעו בגרסה הבאה.', // draft copy

  'inbox.title': 'התראות', // verbatim
  'inbox.empty': 'אין התראות חדשות', // verbatim
  'inbox.unread': 'לא נקרא', // draft copy
  'inbox.gone': 'הפריט הזה כבר לא קיים.', // draft copy
  'inbox.loadMore': 'טעינת עוד', // draft copy

  'account.title': 'חשבון', // verbatim
  'account.phone': 'טלפון מאומת', // draft copy
  'account.theme.label': 'מראה', // verbatim (S-06 label)
  'account.theme.light': 'בהיר', // verbatim
  'account.theme.dark': 'כהה', // verbatim
  'account.theme.system': 'לפי המכשיר', // verbatim
  'account.language.label': 'שפה', // verbatim
  'account.language.he': 'עברית', // verbatim
  'account.language.en': 'English', // verbatim
  'account.form.label': 'פנייה', // verbatim
  'account.form.masculine': 'זכר', // verbatim
  'account.form.feminine': 'נקבה', // verbatim
  'account.form.preferNotToSay': 'לא לציין', // verbatim
  'account.roles.label': 'תפקיד פעיל', // draft copy
  'account.role.member': 'מתאמן/ת', // draft copy
  'account.role.trainer': 'מאמן/ת', // draft copy
  'account.role.consultant': 'יועץ/ת', // draft copy
  'account.role.receptionist': 'קבלה', // draft copy
  'account.role.manager': 'מנהל/ת', // draft copy
  'account.signOut': 'התנתקות', // verbatim
};
