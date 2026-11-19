# Hebrew review: change list part 9 (L22-L24)

For the user's approval (D462, D463; plan `2026-11-19-android-change-list-9.md`, Task 1). Each entry shows the current text and the proposal in the three forms: masculine (m), feminine (f) and slash (s, used when the form is unknown, e.g. before sign-in). Only the "ניתן ל..." sentence changes; the rest of each text is as it is today. English does not change, apart from the wrong-code hint (L24).

★ = the slash form keeps "ניתן": the direct verb ends in a final letter in the masculine (הוסף, לחץ, החלף), and a slash form never uses such a word (`.claude/rules/strings.md`).

## L23: guidance lines become direct instructions (D462)

### `common.tryAgainIn`

Where: Android: PendingScreen.kt, PhoneScreen.kt; Windows: CodeEntry.tsx.

- Now: ניתן לנסות שוב בעוד {seconds} שנ׳
- m: נסה שוב בעוד {seconds} שנ׳
- f: נסי שוב בעוד {seconds} שנ׳
- s: נסה/י שוב בעוד {seconds} שנ׳

### `formOfAddress.subtitle`

Where: Android: FormOfAddressScreen.kt; Windows: FormOfAddress.tsx.

- Now: הבחירה קובעת רק את הניסוח בעברית. ניתן לשנות אותה בכל עת במסך "הגדרות".
- m: הבחירה קובעת רק את הניסוח בעברית. שנה אותה בכל עת במסך "הגדרות".
- f: הבחירה קובעת רק את הניסוח בעברית. שני אותה בכל עת במסך "הגדרות".
- s: הבחירה קובעת רק את הניסוח בעברית. שנה/י אותה בכל עת במסך "הגדרות".

### `phone.neutral`

Where: Android: PhoneScreen.kt; Windows: PhoneSignIn.tsx.

- Now: אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? ניתן לפנות לקבלה בסניף.
- m: אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? פנה לקבלה בסניף.
- f: אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? פני לקבלה בסניף.
- s: אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? פנה/י לקבלה בסניף.

### `deskPending.declined`

Where: Android: DeskSignInModel.kt; Windows: DeskSignIn.tsx.

- Now: הקבלה דחתה את הבקשה. ניתן לבקש שוב בקבלה.
- m: הקבלה דחתה את הבקשה. בקש שוב בקבלה.
- f: הקבלה דחתה את הבקשה. בקשי שוב בקבלה.
- s: הקבלה דחתה את הבקשה. בקש/י שוב בקבלה.

### `deskSignIn.expired`

Where: Android: DeskSignInModel.kt; Windows: DeskSignIn.tsx.

- Now: הבקשה בקבלה פגה. ניתן לשלוח בקשה חדשה.
- m: הבקשה בקבלה פגה. שלח בקשה חדשה.
- f: הבקשה בקבלה פגה. שלחי בקשה חדשה.
- s: הבקשה בקבלה פגה. שלח/י בקשה חדשה.

### `media.tooLarge`

Where: Android: —; Windows: useUpload.ts.

- Now: הקובץ גדול מדי. ניתן לבחור קובץ קטן יותר.
- m: הקובץ גדול מדי. בחר קובץ קטן יותר.
- f: הקובץ גדול מדי. בחרי קובץ קטן יותר.
- s: הקובץ גדול מדי. בחר/י קובץ קטן יותר.

### `media.uploadFailed`

Where: Android: BranchInfoEditModel.kt, CardEditModel.kt, GalleryEditModel.kt; Windows: useUpload.ts.

- Now: לא הצלחנו להעלות את הקובץ. ניתן לנסות שוב.
- m: לא הצלחנו להעלות את הקובץ. נסה שוב.
- f: לא הצלחנו להעלות את הקובץ. נסי שוב.
- s: לא הצלחנו להעלות את הקובץ. נסה/י שוב.

### `media.unreadable`

Where: Android: picking a photo for the branch card, gallery or info (Prepared.kt); Windows: the same pickers, as the error `MEDIA_UNREADABLE`.

- Now: לא הצלחנו לקרוא את התמונה. ניתן לבחור תמונת JPEG או PNG.
- m: לא הצלחנו לקרוא את התמונה. בחר תמונת JPEG או PNG.
- f: לא הצלחנו לקרוא את התמונה. בחרי תמונת JPEG או PNG.
- s: לא הצלחנו לקרוא את התמונה. בחר/י תמונת JPEG או PNG.

### `crop.hint`

Where: Android: CropScreen.kt; Windows: —.

- Now: ניתן לגרור ולהגדיל כדי לבחור מה יופיע במסגרת.
- m: גרור והגדל כדי לבחור מה יופיע במסגרת.
- f: גררי והגדילי כדי לבחור מה יופיע במסגרת.
- s: גרור/י והגדל/י כדי לבחור מה יופיע במסגרת.

### `branch.loadFailed`

Where: Android: BranchPage.kt; Windows: BranchPage.tsx.

- Now: לא הצלחנו לטעון את פרטי הסניף. ניתן לנסות שוב.
- m: לא הצלחנו לטעון את פרטי הסניף. נסה שוב.
- f: לא הצלחנו לטעון את פרטי הסניף. נסי שוב.
- s: לא הצלחנו לטעון את פרטי הסניף. נסה/י שוב.

### `booking.noCounselling` ★

Where: Android: BookingViewModel.kt; Windows: BookDialog.tsx.

- Now: לא נשארו פגישות ייעוץ בחבילה. ניתן להוסיף חבילה בכרטיס המנוי.
- m: לא נשארו פגישות ייעוץ בחבילה. הוסף חבילה בכרטיס המנוי.
- f: לא נשארו פגישות ייעוץ בחבילה. הוסיפי חבילה בכרטיס המנוי.
- s: לא נשארו פגישות ייעוץ בחבילה. ניתן להוסיף חבילה בכרטיס המנוי. (unchanged ★)

### `appointments.noTrainer`

Where: Android: MemberAppointmentsScreen.kt; Windows: —.

- Now: עדיין לא שויך אליך מאמן. ניתן לפנות לסניף בוואטסאפ.
- m: עדיין לא שויך אליך מאמן. כתוב לנו בוואטסאפ.
- f: עדיין לא שויך אליך מאמן. כתבי לנו בוואטסאפ.
- s: עדיין לא שויך אליך מאמן. כתוב/י לנו בוואטסאפ.

### `appointments.rejoin`

Where: Android: MemberAppointmentsScreen.kt; Windows: —.

- Now: המנוי אינו פעיל, ולכן לא ניתן לקבוע תורים חדשים. ניתן לפנות לקבלה כדי לחדש.
- m: המנוי אינו פעיל, ולכן לא ניתן לקבוע תורים חדשים. פנה לקבלה כדי לחדש.
- f: המנוי אינו פעיל, ולכן לא ניתן לקבוע תורים חדשים. פני לקבלה כדי לחדש.
- s: המנוי אינו פעיל, ולכן לא ניתן לקבוע תורים חדשים. פנה/י לקבלה כדי לחדש.

### `appointments.reminderWho`

Where: Android: AppointmentDetailScreen.kt; Windows: DetailPane.tsx.

- Now: ניתן לבחור למי לשלוח את התזכורת.
- m: בחר למי לשלוח את התזכורת.
- f: בחרי למי לשלוח את התזכורת.
- s: בחר/י למי לשלוח את התזכורת.

### `appointments.chooseType`

Where: Android: SelfBookingScreen.kt; Windows: —.

- Now: ניתן לבחור סוג אימון.
- m: בחר סוג אימון.
- f: בחרי סוג אימון.
- s: בחר/י סוג אימון.

### `appointments.chooseDay`

Where: Android: BookingScreen.kt, MoveScreen.kt, SelfBookingScreen.kt; Windows: —.

- Now: ניתן לבחור יום.
- m: בחר יום.
- f: בחרי יום.
- s: בחר/י יום.

### `appointments.chooseTime`

Where: Android: BookingScreen.kt, MoveScreen.kt, SelfBookingScreen.kt; Windows: —.

- Now: ניתן לבחור שעה.
- m: בחר שעה.
- f: בחרי שעה.
- s: בחר/י שעה.

### `appointments.notFreeNote`

Where: Android: —; Windows: TimePicker.tsx.

- Now: השעה הזו כבר לא פנויה. ניתן לבחור שעה אחרת.
- m: השעה הזו כבר לא פנויה. בחר שעה אחרת.
- f: השעה הזו כבר לא פנויה. בחרי שעה אחרת.
- s: השעה הזו כבר לא פנויה. בחר/י שעה אחרת.

### `appointments.chooseMember`

Where: Android: BookingScreen.kt; Windows: —.

- Now: ניתן לבחור מתאמן/ת.
- m: בחר מתאמן/ת.
- f: בחרי מתאמן/ת.
- s: בחר/י מתאמן/ת.

### `handoff.choose`

Where: Android: MoveScreen.kt; Windows: RescheduleDialog.tsx.

- Now: ניתן לבחור מאמן.
- m: בחר מאמן.
- f: בחרי מאמן.
- s: בחר/י מאמן.

### `reassign.choose`

Where: Android: ReassignDialog.kt; Windows: ReassignDialog.tsx.

- Now: ניתן לבחור מאמן.
- m: בחר מאמן.
- f: בחרי מאמן.
- s: בחר/י מאמן.

### `consultant.choose`

Where: Android: ConsultantDialog.kt; Windows: ConsultantDialog.tsx.

- Now: ניתן לבחור יועץ.
- m: בחר יועץ.
- f: בחרי יועץ.
- s: בחר/י יועץ.

### `partner.choose`

Where: Android: AddPackageDialog.kt, LinkPartnerScreen.kt; Windows: AddPackageDialog.tsx, LinkPartnerDialog.tsx.

- Now: ניתן לבחור בן/בת זוג.
- m: בחר בן/בת זוג.
- f: בחרי בן/בת זוג.
- s: בחר/י בן/בת זוג.

### `certificate.pdfUnreadable`

Where: Android: PdfViewer.kt; Windows: CertificateDialog.tsx, CertificateEditor.tsx, PdfViewer.tsx.

- Now: לא הצלחנו לקרוא את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה. ניתן לבחור קובץ אחר.
- m: לא הצלחנו לקרוא את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה. בחר קובץ אחר.
- f: לא הצלחנו לקרוא את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה. בחרי קובץ אחר.
- s: לא הצלחנו לקרוא את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה. בחר/י קובץ אחר.

### `visibility.unchanged` ★

Where: Android: VisibilityScreen.kt; Windows: VisibilityDialog.tsx.

- Now: עדיין לא בוצע שינוי. ניתן להחליף מתג ואז ללחוץ על החלה.
- m: עדיין לא בוצע שינוי. החלף מתג ואז לחץ על החלה.
- f: עדיין לא בוצע שינוי. החליפי מתג ואז לחצי על החלה.
- s: עדיין לא בוצע שינוי. ניתן להחליף מתג ואז ללחוץ על החלה. (unchanged ★)

### `branch.mediaUnavailable`

Where: Android: BranchInfoEditScreen.kt, CardEditScreen.kt, GalleryEditScreen.kt; Windows: BranchInfoDialog.tsx, CardEditorDialog.tsx, GalleryDialog.tsx.

- Now: לא ניתן לשנות תמונות וקבצים כרגע. ניתן לנסות שוב בעוד כמה דקות.
- m: לא ניתן לשנות תמונות וקבצים כרגע. נסה שוב בעוד כמה דקות.
- f: לא ניתן לשנות תמונות וקבצים כרגע. נסי שוב בעוד כמה דקות.
- s: לא ניתן לשנות תמונות וקבצים כרגע. נסה/י שוב בעוד כמה דקות.

### `branchEdit.phoneInvalid`

Where: Android: BranchInfoEditScreen.kt; Windows: BranchInfoDialog.tsx.

- Now: ניתן להזין מספר טלפון תקין, למשל 050-1234567.
- m: הקלד מספר טלפון תקין, למשל 050-1234567.
- f: הקלידי מספר טלפון תקין, למשל 050-1234567.
- s: הקלד/י מספר טלפון תקין, למשל 050-1234567.

### `branch.location.shortLink`

Where: Android: LocationEditModel.kt; Windows: LocationDialog.tsx.

- Now: לא ניתן לקרוא קישור מקוצר. ניתן לפתוח אותו ב-Google Maps ולהדביק את הכתובת המלאה מהדפדפן, או להזין קואורדינטות.
- m: לא ניתן לקרוא קישור מקוצר. פתח אותו ב-Google Maps והדבק את הכתובת המלאה מהדפדפן, או הקלד קואורדינטות.
- f: לא ניתן לקרוא קישור מקוצר. פתחי אותו ב-Google Maps והדביקי את הכתובת המלאה מהדפדפן, או הקלידי קואורדינטות.
- s: לא ניתן לקרוא קישור מקוצר. פתח/י אותו ב-Google Maps והדבק/י את הכתובת המלאה מהדפדפן, או הקלד/י קואורדינטות.

### `branch.location.unrecognised`

Where: Android: LocationEditModel.kt; Windows: LocationDialog.tsx.

- Now: לא נמצא מיקום בטקסט הזה. ניתן להדביק קישור מלא של Google Maps או להזין קו רוחב וקו אורך.
- m: לא נמצא מיקום בטקסט הזה. הדבק קישור מלא של Google Maps או הקלד קו רוחב וקו אורך.
- f: לא נמצא מיקום בטקסט הזה. הדביקי קישור מלא של Google Maps או הקלידי קו רוחב וקו אורך.
- s: לא נמצא מיקום בטקסט הזה. הדבק/י קישור מלא של Google Maps או הקלד/י קו רוחב וקו אורך.

### `branch.location.dragHint`

Where: Android: LocationEditScreen.kt, PinMap.kt; Windows: —.

- Now: ניתן לגרור את הסיכה אל הכניסה המדויקת.
- m: גרור את הסיכה אל הכניסה המדויקת.
- f: גררי את הסיכה אל הכניסה המדויקת.
- s: גרור/י את הסיכה אל הכניסה המדויקת.

### `branch.location.clickHint` ★

Where: Android: —; Windows: LocationDialog.tsx.

- Now: ניתן ללחוץ על המפה כדי למקם את הסיכה בכניסה המדויקת. מקשי החיצים מזיזים את המפה, והמקשים + ו- מקרבים ומרחיקים.
- m: לחץ על המפה כדי למקם את הסיכה בכניסה המדויקת. מקשי החיצים מזיזים את המפה, והמקשים + ו- מקרבים ומרחיקים.
- f: לחצי על המפה כדי למקם את הסיכה בכניסה המדויקת. מקשי החיצים מזיזים את המפה, והמקשים + ו- מקרבים ומרחיקים.
- s: ניתן ללחוץ על המפה כדי למקם את הסיכה בכניסה המדויקת. מקשי החיצים מזיזים את המפה, והמקשים + ו- מקרבים ומרחיקים. (unchanged ★)

### `auth.sessionEnded.revoked`

Where: Android: PhoneScreen.kt; Windows: SignIn.tsx.

- Now: החיבור לחשבון הסתיים. ניתן להיכנס שוב.
- m: החיבור לחשבון הסתיים. היכנס שוב.
- f: החיבור לחשבון הסתיים. היכנסי שוב.
- s: החיבור לחשבון הסתיים. היכנס/י שוב.

### `auth.code.resendIn`

Where: Android: —; Windows: CodeEntry.tsx.

- Now: ניתן לבקש קוד חדש בעוד {seconds} שנ׳
- m: בקש קוד חדש בעוד {seconds} שנ׳
- f: בקשי קוד חדש בעוד {seconds} שנ׳
- s: בקש/י קוד חדש בעוד {seconds} שנ׳

### `auth.code.rateLimited`

Where: Android: —; Windows: ChangePin.tsx, CodeEntry.tsx, DeskSignIn.tsx, Pending.tsx, PhoneSignIn.tsx, PinEntry.tsx.

- Now: בוצעו יותר מדי ניסיונות. ניתן לנסות שוב בעוד {count} דק׳.
- m: בוצעו יותר מדי ניסיונות. נסה שוב בעוד {count} דק׳.
- f: בוצעו יותר מדי ניסיונות. נסי שוב בעוד {count} דק׳.
- s: בוצעו יותר מדי ניסיונות. נסה/י שוב בעוד {count} דק׳.

### `auth.pin.locked`

Where: Android: —; Windows: PinEntry.tsx.

- Now: הקוד האישי ננעל. ניתן להיכנס עם קוד אימות בוואטסאפ.
- m: הקוד האישי ננעל. היכנס עם קוד אימות בוואטסאפ.
- f: הקוד האישי ננעל. היכנסי עם קוד אימות בוואטסאפ.
- s: הקוד האישי ננעל. היכנס/י עם קוד אימות בוואטסאפ.

### `auth.setPin.body` ★

Where: Android: —; Windows: SetPin.tsx.

- Now (m): בחר ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן.
- Now (f): בחרי ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן.
- Now (s): בחר/י ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן.
- m: בחר ארבע ספרות. בפעם הבאה במחשב הזה לחץ על התמונה והקלד אותן.
- f: בחרי ארבע ספרות. בפעם הבאה במחשב הזה לחצי על התמונה והקלידי אותן.
- s: בחר/י ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן. (unchanged ★)

### `auth.setPin.mismatch`

Where: Android: —; Windows: ChangePin.tsx, SetPin.tsx.

- Now: שני הקודים שונים. ניתן לנסות שוב.
- m: שני הקודים שונים. נסה שוב.
- f: שני הקודים שונים. נסי שוב.
- s: שני הקודים שונים. נסה/י שוב.

### `inbox.select`

Where: Android: —; Windows: InboxPage.tsx.

- Now: ניתן לבחור הודעה כדי לקרוא אותה.
- m: בחר הודעה כדי לקרוא אותה.
- f: בחרי הודעה כדי לקרוא אותה.
- s: בחר/י הודעה כדי לקרוא אותה.

### `inbox.notificationsOff`

Where: not shown anywhere today (the key exists in the catalog only); changed so it is ready when used.

- Now: ההתראות של האפליקציה כבויות. ניתן להפעיל אותן בהגדרות הטלפון כדי לקבל תזכורות; תיבת ההודעות מציגה הכול בכל מקרה.
- m: ההתראות של האפליקציה כבויות. הפעל אותן בהגדרות הטלפון כדי לקבל תזכורות; תיבת ההודעות מציגה הכול בכל מקרה.
- f: ההתראות של האפליקציה כבויות. הפעילי אותן בהגדרות הטלפון כדי לקבל תזכורות; תיבת ההודעות מציגה הכול בכל מקרה.
- s: ההתראות של האפליקציה כבויות. הפעל/י אותן בהגדרות הטלפון כדי לקבל תזכורות; תיבת ההודעות מציגה הכול בכל מקרה.

### `error INVALID_CURSOR`

Where: API error; raised in booking-read.ts, load.ts.

- Now: לא הצלחנו לטעון את המשך הרשימה. ניתן לרענן ולנסות שוב.
- m: לא הצלחנו לטעון את המשך הרשימה. נסה שוב.
- f: לא הצלחנו לטעון את המשך הרשימה. נסי שוב.
- s: לא הצלחנו לטעון את המשך הרשימה. נסה/י שוב.

### `error MEDIA_HAS_METADATA`

Where: API error; raised in save.ts, uploads.ts.

- Now: התמונה לא התקבלה כי היא כוללת מידע נסתר. ניתן לבחור תמונה אחרת.
- m: התמונה לא התקבלה כי היא כוללת מידע נסתר. בחר תמונה אחרת.
- f: התמונה לא התקבלה כי היא כוללת מידע נסתר. בחרי תמונה אחרת.
- s: התמונה לא התקבלה כי היא כוללת מידע נסתר. בחר/י תמונה אחרת.

### `error DESKTOP_DEVICE_UNKNOWN`

Where: API error; raised in desktop-auth.ts.

- Now: המחשב הזה כבר לא זוכר את החשבון. ניתן להיכנס עם מספר הטלפון.
- m: המחשב הזה כבר לא זוכר את החשבון. היכנס עם מספר הטלפון.
- f: המחשב הזה כבר לא זוכר את החשבון. היכנסי עם מספר הטלפון.
- s: המחשב הזה כבר לא זוכר את החשבון. היכנס/י עם מספר הטלפון.

### `error ACCOUNT_DISABLED`

Where: API error; raised in sign-in.ts.

- Now: החשבון הזה לא פעיל. ניתן לפנות לקבלה.
- m: החשבון הזה לא פעיל. פנה לקבלה.
- f: החשבון הזה לא פעיל. פני לקבלה.
- s: החשבון הזה לא פעיל. פנה/י לקבלה.

## L23: inbox notices (D462)

Notices are rendered when the inbox is read, so notices already in the inbox also show the new text; push notifications already delivered keep the old wording. The form is the reader's. `{name}` marks a value filled in when the notice is sent.

### notice `slots_published_consultant`

Who reads it: members.

- Now: פורסמה זמינות חדשה אצל {consultant_name} החל מ-{period_start}. ניתן להתחיל לקבוע פגישות.
- m: פורסמה זמינות חדשה אצל {consultant_name} החל מ-{period_start}. קבע פגישות כבר עכשיו.
- f: פורסמה זמינות חדשה אצל {consultant_name} החל מ-{period_start}. קבעי פגישות כבר עכשיו.
- s: פורסמה זמינות חדשה אצל {consultant_name} החל מ-{period_start}. קבע/י פגישות כבר עכשיו.

### notice `provider_lock_reminder`

Who reads it: trainers and consultants.

- Now: הזמינות שלך לשבוע שמתחיל ב-{period_start} תינעל ותפורסם ב-{locks_at}. ניתן לעדכן אותה עד אז.
- m: הזמינות שלך לשבוע שמתחיל ב-{period_start} תינעל ותפורסם ב-{locks_at}. שנה אותה עד אז.
- f: הזמינות שלך לשבוע שמתחיל ב-{period_start} תינעל ותפורסם ב-{locks_at}. שני אותה עד אז.
- s: הזמינות שלך לשבוע שמתחיל ב-{period_start} תינעל ותפורסם ב-{locks_at}. שנה/י אותה עד אז.

### notice `standing_occurrence_skipped`

Who reads it: the trainer.

- Now: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} לא נקבע: {reason}. ניתן לקבוע מועד אחר דרך הזמינות.
- m: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} לא נקבע: {reason}. קבע מועד אחר דרך הזמינות.
- f: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} לא נקבע: {reason}. קבעי מועד אחר דרך הזמינות.
- s: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} לא נקבע: {reason}. קבע/י מועד אחר דרך הזמינות.

### notice `standing_occurrence_outside_hours`

Who reads it: the trainer.

- Now: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום, ניתן להזיז או לבטל אותו.
- m: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזז או בטל אותו.
- f: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזיזי או בטלי אותו.
- s: האימון של {member_name} ב{starts_at} {starts_at} בשעה {starts_at} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזז/י או בטל/י אותו.

### notice `couple_linked`

Who reads it: both partners.

- Now: הקישור עם {partner_name} לאימוני זוגות אושר. ניתן לקבוע אימוני זוגות.
- m: הקישור עם {partner_name} לאימוני זוגות אושר. קבע אימוני זוגות כבר עכשיו.
- f: הקישור עם {partner_name} לאימוני זוגות אושר. קבעי אימוני זוגות כבר עכשיו.
- s: הקישור עם {partner_name} לאימוני זוגות אושר. קבע/י אימוני זוגות כבר עכשיו.

### notice `credit_request_free_workout`

Who reads it: the approving manager.

- Now: התקבלה בקשה מ{requester_name} לאימון מתנה עבור {member_name}. ניתן לאשר או לדחות.
- m: התקבלה בקשה מ{requester_name} לאימון מתנה עבור {member_name}. אשר או דחה.
- f: התקבלה בקשה מ{requester_name} לאימון מתנה עבור {member_name}. אשרי או דחי.
- s: התקבלה בקשה מ{requester_name} לאימון מתנה עבור {member_name}. אשר/י או דחה/י.

### notice `credit_request_no_charge`

Who reads it: the approving manager.

- Now: התקבלה בקשה מ{requester_name} להחזיר את האימון של {member_name} ב-{starts_at}, שבוטל בלי להחזיר אותו. ניתן לאשר או לדחות.
- m: התקבלה בקשה מ{requester_name} להחזיר את האימון של {member_name} ב-{starts_at}, שבוטל בלי להחזיר אותו. אשר או דחה.
- f: התקבלה בקשה מ{requester_name} להחזיר את האימון של {member_name} ב-{starts_at}, שבוטל בלי להחזיר אותו. אשרי או דחי.
- s: התקבלה בקשה מ{requester_name} להחזיר את האימון של {member_name} ב-{starts_at}, שבוטל בלי להחזיר אותו. אשר/י או דחה/י.

## L24: one hint for every wrong code (D463)

`CHALLENGE_INVALID` (a wrong code, on the phone and on Windows' phone sign-in). Nothing tells a registered number from an unregistered one (D181).

- Now: m: הקוד שגוי. נסה שוב. / f: הקוד שגוי. נסי שוב. / s: הקוד שגוי. נסה/י שוב.
- m: הקוד שגוי, או שהמספר לא רשום אצלנו. נסה שוב או פנה לקבלה.
- f: הקוד שגוי, או שהמספר לא רשום אצלנו. נסי שוב או פני לקבלה.
- s: הקוד שגוי, או שהמספר לא רשום אצלנו. נסה/י שוב או פנה/י לקבלה.
- English: The code is wrong, or the number is not registered with us. Try again or ask at reception.

On the two Windows screens where the number is already known to be registered (the quick code of a remembered person, and the code before choosing a PIN), a wrong code keeps today's plain text `phone.wrongCode` (user, 2026-11-19): m: הקוד שגוי. נסה שוב. / f: הקוד שגוי. נסי שוב. / s: הקוד שגוי. נסה/י שוב.; English: The code is wrong. Check it and try again.

## L22: the Windows countdown after the second code

After the second code, Windows shows the countdown line with `common.tryAgainIn` (the line above, "נסה שוב בעוד {seconds} שנ׳"), as Android already does, instead of `auth.code.resendIn`, because a new code is no longer offered there. No new text.

## Kept as is

Statements, rules and refusals, where "ניתן" is not guidance: `booking.counsellingExpired`, `appointments.trainerMissing`, `memberAdmin.activateBody`, `memberAdmin.deactivateBody`, `standing.noProfile`, `cardEdit.mediaNeedsRole`, `auth.staffOnly.body`, `sessions.revokeConfirm` (about another person), `purchases.givenBy` ("נִתַּן", given), `update.failed`; errors `REQUEST_OWN`, `LAST_OWN_MANAGER_ROLE`, `PHONE_CHANGE_NEEDS_RECOVERY`, `AVAILABILITY_HAS_BOOKINGS`, `COUPLE_REQUIRED`, `COUPLE_HAS_FUTURE_SESSIONS`, `COUPLE_MEMBER_INACTIVE`, `CERTIFICATE_LIMIT`, `PARTNER_INACTIVE`, `MEMBER_INACTIVE`, `TRAINER_NOT_ASSIGNED`, `PACKAGE_EXPIRED`, `PARTNER_PACKAGE_EXPIRED`, `TOUR_GIVER_INVALID`. Lines with "צריך ל..." and "לא ניתן" also stay.

## The user's answer

AskUserQuestion, 2026-11-19 14:46: "Approve as written (Recommended)" for the whole list above (L23, the inbox notices and L24), and "Keep 'ניתן' in slash (Recommended)" for the four ★ rows.
