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

// "verbatim" = wording from docs/pilot/SCREEN_JOURNEYS.md; the rest is the final copy from the app wording research (D204).
export const he: Record<StringKey, HeEntry> = {
  'common.retry': 'ניסיון חוזר',
  'common.cancel': 'ביטול',
  'common.continue': 'המשך',
  'common.back': 'חזרה',
  'common.loading': 'טוען…',
  'common.networkError': g(
    'אין חיבור לאינטרנט. בדוק את החיבור ונסה שוב.',
    'אין חיבור לאינטרנט. בדקי את החיבור ונסי שוב.',
    'אין חיבור לאינטרנט. בדוק/י את החיבור ונסה/י שוב.',
  ),
  'common.unexpectedError': g('משהו השתבש. נסה שוב.', 'משהו השתבש. נסי שוב.', 'משהו השתבש. נסה/י שוב.'),
  'common.tryAgainIn': 'אפשר לנסות שוב בעוד {seconds} שנ׳',

  'signIn.title': 'כניסה', // verbatim (S-01 title)
  'signIn.google': 'המשך עם Google', // verbatim
  'signIn.apple': 'המשך עם Apple', // verbatim
  'signIn.emailPassword': 'כניסה עם אימייל וסיסמה', // verbatim
  'signIn.signUp': 'הרשמה', // verbatim
  'signIn.email': 'אימייל',
  'signIn.password': 'סיסמה',
  'signIn.submit': 'כניסה',
  'signIn.forgotPassword': 'שכחת סיסמה?',
  'signIn.resetSent': 'אם האימייל רשום אצלנו, שלחנו אליו קישור לאיפוס הסיסמה.',
  'signIn.checkEmail': g(
    'שלחנו אימייל לאימות אל {email}. לחץ על הקישור שבו ואז היכנס.',
    'שלחנו אימייל לאימות אל {email}. לחצי על הקישור שבו ואז היכנסי.',
    'שלחנו אימייל לאימות אל {email}. לחץ/י על הקישור שבו ואז היכנס/י.',
  ),
  'signIn.wrongCredentials': 'האימייל או הסיסמה שגויים.',
  'signIn.enterEmail': g('הזן קודם את כתובת האימייל.', 'הזיני קודם את כתובת האימייל.', 'הזן/י קודם את כתובת האימייל.'),
  'signIn.emailNotConfirmed': 'כתובת האימייל עדיין לא אומתה. כדאי לבדוק בתיבת הדואר.',

  'formOfAddress.title': 'איך לפנות אליך?', // verbatim (S-08 title)
  'formOfAddress.subtitle': 'הבחירה קובעת רק את הניסוח בעברית. אפשר לשנות אותה בכל עת במסך "חשבון".',
  'formOfAddress.masculine': 'לשון זכר', // verbatim
  'formOfAddress.feminine': 'לשון נקבה', // verbatim
  'formOfAddress.preferNotToSay': 'מעדיף/ה לא לציין', // verbatim

  'phone.title': 'אימות מספר טלפון', // verbatim (S-02 title)
  'phone.field': 'מספר טלפון',
  'phone.send': 'שליחת קוד בוואטסאפ',
  'phone.codeSentTo': 'שלחנו קוד בוואטסאפ אל {phone}', // verbatim (number replaced by placeholder)
  'phone.neutral': 'אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? אפשר לכתוב לנו בוואטסאפ', // D181 proposed copy, last sentence reworded (D204)
  'phone.codeField': 'קוד אימות',
  'phone.verify': 'אימות',
  'phone.resend': 'שליחה חוזרת', // verbatim
  'phone.changeNumber': 'שינוי מספר', // verbatim
  'phone.deskInstead': 'לא קיבלת קוד? אימות בקבלה',
  'phone.wrongCode': g(
    'הקוד שגוי. נסה שוב.',
    'הקוד שגוי. נסי שוב.',
    'הקוד שגוי. נסה/י שוב.',
  ),
  'phone.checkFailed': g(
    'לא הצלחנו לאמת את הקוד. בקש קוד חדש.',
    'לא הצלחנו לאמת את הקוד. בקשי קוד חדש.',
    'לא הצלחנו לאמת את הקוד. בקש/י קוד חדש.',
  ),

  'pending.title': 'החשבון ממתין לאישור', // verbatim (S-03 title)
  'pending.body': g(
    'המספר שלך עדיין לא רשום בסניף. פנה לקבלה כדי להשלים את ההרשמה.',
    'המספר שלך עדיין לא רשום בסניף. פני לקבלה כדי להשלים את ההרשמה.',
    'המספר שלך עדיין לא רשום בסניף. פנה/י לקבלה כדי להשלים את ההרשמה.',
  ), // verbatim (slash form is the SCREEN_JOURNEYS text; masculine/feminine derived per brief)
  'pending.whatsapp': 'שליחת הודעה לסניף בוואטסאפ', // verbatim
  'pending.checkAgain': 'בדיקה חוזרת', // verbatim
  'pending.stillPending': 'המספר שלך עדיין לא רשום בסניף.',

  'deskPending.title': 'אימות בקבלה',
  'deskPending.reference': 'מזהה הבקשה שלך',
  'deskPending.body': g(
    'הצג את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.',
    'הציגי את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.',
    'הצג/י את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.',
  ),
  'deskPending.checkAgain': 'בדיקה חוזרת',
  'deskPending.declined': g('הקבלה דחתה את הבקשה. אפשר לבקש שוב בקבלה.', 'הקבלה דחתה את הבקשה. אפשר לבקש שוב בקבלה.', 'הקבלה דחתה את הבקשה. אפשר לבקש שוב בקבלה.'),
  'deskPending.expired': 'הבקשה בקבלה פגה אחרי 24 שעות. אפשר לשלוח בקשה חדשה.',
  'deskPending.useCode': 'ניסיון חוזר עם קוד בוואטסאפ',

  'desk.open': 'ממתינים לאישור',
  'desk.title': 'ממתינים לאישור',
  'desk.empty': 'אין כרגע בקשות שממתינות לאישור.',
  'desk.noName': 'לא הוזן שם',
  'desk.noMatch': 'לא נמצאו מנוי או איש צוות עם הטלפון הזה',
  'desk.staffBadge': 'צוות',
  'desk.approve': 'אישור',
  'desk.decline': 'דחייה',
  'desk.confirmApprove': 'לאשר את {name}? צריך לבדוק תעודה מזהה ולוודא שבטלפון של {name} מופיע {reference}.',
  'desk.confirmDecline': 'לדחות את הבקשה?',

  'tabs.home': 'בית', // verbatim (M-01 title)
  'tabs.inbox': 'התראות', // verbatim (S-05 title)
  'tabs.branch': 'הסניף',
  'team.title': 'צוות',
  'team.empty': 'עדיין אין אנשי צוות להצגה.',
  'team.role.trainer': 'אימונים',
  'team.role.consultant': 'ייעוץ',
  'account.myCard': 'הכרטיס שלי',
  'branch.edit': 'עריכת דף הסניף',
  'tabs.account': 'חשבון', // verbatim (S-06 title)

  'home.placeholder.member': 'מסכי קביעת האימונים יתווספו בגרסה מאוחרת יותר.',
  'home.placeholder.trainer': 'מסכי המאמנים יתווספו בגרסה מאוחרת יותר.',
  'home.placeholder.consultant': 'מסכי היועצים יתווספו בגרסה מאוחרת יותר.',
  'home.placeholder.receptionist': 'מסכי הקבלה יתווספו בגרסה מאוחרת יותר.',
  'home.placeholder.manager': 'מסכי הניהול יתווספו בגרסה מאוחרת יותר.',

  'inbox.title': 'התראות', // verbatim
  'inbox.empty': 'אין התראות חדשות', // verbatim
  'inbox.unread': 'לא נקראה',
  'inbox.gone': 'ההתראה הזו כבר לא זמינה.',
  'inbox.loadMore': 'הצגת התראות נוספות',

  'account.title': 'חשבון', // verbatim
  'account.phone': 'מספר טלפון מאומת',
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
  'account.roles.label': 'תפקיד פעיל',
  'account.role.member': g('מתאמן', 'מתאמנת', 'מתאמן/ת'),
  'account.role.trainer': g('מאמן', 'מאמנת', 'מאמן/ת'),
  'account.role.consultant': g('יועץ', 'יועצת', 'יועץ/ת'),
  'account.role.receptionist': 'צוות קבלה',
  'account.role.manager': g('מנהל', 'מנהלת', 'מנהל/ת'),
  'account.signOut': 'התנתקות', // verbatim

  'media.tooLarge': 'הקובץ גדול מדי. אפשר לבחור קובץ קטן יותר.',
  'media.uploadFailed': 'לא הצלחנו להעלות את הקובץ. אפשר לנסות שוב.',
  'media.pick': 'בחירת תמונה',
  'media.replace': 'החלפה',
  'media.remove': 'הסרה',
  'branch.open': 'פרטי הסניף ושעות הפעילות',
  'branch.title': 'הסניף',
  'branch.reception': 'קבלה',
  'branch.customerService': 'שירות לקוחות',
  'branch.contactWhatsApp': 'שליחת הודעה בוואטסאפ',
  'branch.mapsGoogle': 'Google Maps',
  'branch.mapsWaze': 'Waze',
  'branch.mapsApple': 'Apple Maps',
  'branch.gallery': 'גלריה',
  'branch.loadFailed': 'לא הצלחנו לטעון את פרטי הסניף. אפשר לנסות שוב.',
  'hours.title': 'שעות פעילות',
  'hours.today': 'היום',
  'hours.closed': 'סגור',
  'hours.special': 'שעות מיוחדות',
  'hours.weekday.0': 'ראשון',
  'hours.weekday.1': 'שני',
  'hours.weekday.2': 'שלישי',
  'hours.weekday.3': 'רביעי',
  'hours.weekday.4': 'חמישי',
  'hours.weekday.5': 'שישי',
  'hours.weekday.6': 'שבת',
  'viewer.close': 'סגירה',
  'common.close': 'סגירה',
  'appointments.weekdayShort.0': 'יום א׳',
  'appointments.weekdayShort.1': 'יום ב׳',
  'appointments.weekdayShort.2': 'יום ג׳',
  'appointments.weekdayShort.3': 'יום ד׳',
  'appointments.weekdayShort.4': 'יום ה׳',
  'appointments.weekdayShort.5': 'יום ו׳',
  'appointments.weekdayShort.6': 'שבת',
  'tabs.appointments': 'תורים',
  'appointments.upcoming': 'קרובים',
  'appointments.history': 'היסטוריה',
  'appointments.empty.upcoming': 'אין תורים קרובים.',
  'appointments.empty.history': 'אין תורים בהיסטוריה.',
  'appointments.workoutsLeft': 'אימונים שנותרו: {n}',
  'appointments.bookWith': 'קביעת תור עם {trainer}',
  'appointments.noTrainer': 'עדיין לא שויך אליך מאמן. אפשר לפנות לסניף בוואטסאפ.',
  'appointments.messageBranch': 'שליחת הודעה לסניף',
  'appointments.rejoin': 'המנוי אינו פעיל, ולכן אי אפשר לקבוע תורים חדשים. אפשר לפנות לקבלה כדי לחדש.',
  'appointments.cancelled': 'בוטל',
  'appointments.historyTag': 'היסטוריה',
  'appointments.loadMore': 'טעינת עוד',
  'appointments.detail': 'פרטי התור',
  'appointments.with': 'עם {name}',
  'appointments.messageTrainer': 'שליחת הודעה למאמן',
  'appointments.reminder': 'תזכורת בוואטסאפ',
  'appointments.reminderOpened': 'וואטסאפ נפתח. השליחה עצמה לא נבדקת.',
  'appointments.reminderWho': 'אפשר לבחור למי לשלוח את התזכורת.',
  'appointments.cancelAction': 'ביטול התור',
  'appointments.cancelConfirm': 'אישור הביטול',
  'appointments.reason': 'סיבה',
  'appointments.reasonLine': 'סיבה: {reason}',
  'appointments.returnCredit': 'להחזיר את האימון',
  'appointments.credit.package': 'מתוך חבילה',
  'appointments.credit.override': 'ללא אימון (אישור מנהל)',
  'appointments.credit.returned': 'האימון הוחזר',
  'appointments.credit.expired': 'חבילה פגה',
  'appointments.outsideHours': 'מחוץ לשעות הסניף',
  'appointments.openFromInbox': 'פתיחת התור',
  'appointments.bookTitle': 'קביעת תור',
  'appointments.chooseType': 'אפשר לבחור סוג אימון.',
  'appointments.chooseDay': 'אפשר לבחור יום.',
  'appointments.chooseTime': 'אפשר לבחור שעה.',
  'appointments.noTimes': 'אין זמנים',
  'appointments.noTimesAny': 'אין זמנים פנויים בשבועיים הקרובים.',
  'appointments.today': 'היום',
  'appointments.draftTag': 'טיוטה',
  'appointments.prevWeek': 'השבוע הקודם',
  'appointments.nextWeek': 'השבוע הבא',
  'appointments.bookSummary': 'קביעת {type} עם {trainer}, {day} ב-{time}',
  'appointments.bookConfirm': 'אישור הקביעה',
  'appointments.trainerMissing': 'עדיין לא שויך אליך מאמן, ולכן אי אפשר לקבוע תור.',
  'appointments.weekdayLetter.0': 'א',
  'appointments.weekdayLetter.1': 'ב',
  'appointments.weekdayLetter.2': 'ג',
  'appointments.weekdayLetter.3': 'ד',
  'appointments.weekdayLetter.4': 'ה',
  'appointments.weekdayLetter.5': 'ו',
  'appointments.weekdayLetter.6': 'ש',
  'appointments.free': 'פנוי',
  'appointments.freeDraft': 'פנוי · טיוטה',
  'appointments.hiddenBefore': 'תורים נוספים לפני 06:00: {n}',
  'appointments.hiddenAfter': 'תורים נוספים אחרי 23:00: {n}',
  'appointments.providerPicker': 'בחירת נותן שירות',
  'appointments.addBooking': 'הוספת תור',
  'appointments.dayEmpty': 'אין תורים ביום הזה.',
  'appointments.chooseMember': 'אפשר לבחור מתאמן/ת.',
  'appointments.memberSearch': 'חיפוש לפי שם או טלפון',
  'appointments.noMembers': 'לא נמצאו תוצאות.',
  'appointments.memberInactive': 'לא פעיל',
  'appointments.memberChange': 'החלפה',
  'appointments.bookSummaryStaff': 'קביעת {type} עבור {name} עם {trainer}, {day} ב-{time}',
  'appointments.overlapTitle': 'כבר יש תור בשעה הזו',
  'appointments.overlapBody': 'יש כבר תור שחופף לזמן הזה:',
  'appointments.overlapConfirm': 'לקבוע בכל זאת',
  'appointments.overrideOffer': 'לקבוע בלי אימון מהחבילה',
  'appointments.overrideHelp': 'האימון לא יירשם בחבילה. אפשר לכתוב סיבה.',
  'certificate.pdfUnreadable':'לא הצלחנו לקרוא את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה. אפשר לבחור קובץ אחר.',
  'card.edit': 'עריכת הכרטיס',
  'card.manage': 'ניהול נראות',
  'card.call': 'התקשרות',
  'card.whatsapp': 'וואטסאפ',
  'card.certificates': 'תעודות',
  'card.links': 'קישורים',
  'card.hidden': 'מוסתר',
  'card.notFound': 'הכרטיס לא נמצא',
  'card.platform.instagram': 'Instagram',
  'card.platform.facebook': 'Facebook',
  'card.platform.tiktok': 'TikTok',
  'card.platform.youtube': 'YouTube',
  'card.platform.linkedin': 'LinkedIn',
  'card.platform.x': 'X',
  'card.platform.threads': 'Threads',
  'card.platform.website': 'אתר',
  'certificate.title': 'תעודה',
  'certificate.loading': 'טוען את התעודה…',
  'cardEdit.title': 'עריכת הכרטיס',
  'cardEdit.photo': 'תמונה',
  'cardEdit.background': 'תמונת רקע',
  'cardEdit.bio': 'תיאור קצר',
  'cardEdit.showPhone': 'הצגת מספר הטלפון בכרטיס',
  'cardEdit.showPhoneHelp': 'רק בעל הכרטיס יכול להפעיל את ההצגה. מנהל יכול לכבות אותה.',
  'cardEdit.links': 'קישורים',
  'cardEdit.linkInvalid': 'הקישור אינו תקין עבור הרשת הזו. צריך כתובת מלאה שמתחילה ב-https.',
  'cardEdit.reason': 'סיבת השינוי',
  'cardEdit.save': 'שמירה',
  'cardEdit.saved': 'הכרטיס נשמר',
  'visibility.title': 'ניהול נראות',
  'visibility.card': 'הכרטיס',
  'visibility.photo': 'תמונת פרופיל',
  'visibility.background': 'תמונת רקע',
  'visibility.certificate': 'תעודה',
  'visibility.reason': 'סיבת השינוי',
  'visibility.apply': 'החלה',
  'visibility.hiddenNote': 'פריטים מוסתרים לא מוצגים למתאמנים ולצוות אחר',

  'certificate.add': 'הוספת תעודה',
  'certificate.fromPhoto': 'מתמונה',
  'certificate.fromPdf': 'מקובץ PDF',
  'certificate.titleLabel': 'שם התעודה',
  'certificate.moveUp': 'הזזה למעלה',
  'certificate.moveDown': 'הזזה למטה',
  'certificate.rename': 'שינוי שם',
  'certificate.remove': 'הסרה',
  'certificate.removeConfirm': 'להסיר את התעודה מהכרטיס?',
  'branch.mediaUnavailable': 'אי אפשר לשנות תמונות וקבצים כרגע. אפשר לנסות שוב בעוד כמה דקות.',
  'branchEdit.title': 'עריכת דף הסניף',
  'branchEdit.addressHe': 'כתובת בעברית',
  'branchEdit.addressEn': 'כתובת באנגלית',
  'branchEdit.receptionPhone': 'טלפון הקבלה',
  'branchEdit.servicePhone': 'טלפון שירות לקוחות',
  'branchEdit.whatsappPhone': 'מספר וואטסאפ (חובה)',
  'branchEdit.phoneInvalid': 'אפשר להזין מספר טלפון תקין, למשל 050-1234567.',
  'branchEdit.background': 'תמונת רקע',
  'branchEdit.gallery': 'גלריה',
  'branchEdit.location': 'מיקום במפה',
  'branchEdit.save': 'שמירה',
  'branchEdit.saved': 'דף הסניף נשמר',
  'gallery.add': 'הוספת תמונה',
  'gallery.moveEarlier': 'הזזה קדימה',
  'gallery.moveLater': 'הזזה אחורה',
  'gallery.full': 'הגלריה מכילה עד 8 תמונות.',
  'branch.location.paste': 'הדבקת קישור של Google Maps',
  'branch.location.lat': 'קו רוחב',
  'branch.location.lng': 'קו אורך',
  'branch.location.check': 'בדיקה ב-Maps',
  'branch.location.remove': 'הסרת הסיכה',
  'branch.location.removeConfirm': 'להסיר את סיכת המפה מדף הסניף?',
  'branch.location.shortLink': 'אי אפשר לקרוא קישור מקוצר. אפשר לפתוח אותו ב-Google Maps ולהדביק את הכתובת המלאה מהדפדפן, או להזין קואורדינטות.',
  'branch.location.unrecognised': 'לא נמצא מיקום בטקסט הזה. אפשר להדביק קישור מלא של Google Maps או להזין קו רוחב וקו אורך.',
  'branch.location.dragHint': 'אפשר לגרור את הסיכה אל הכניסה המדויקת.',
};
