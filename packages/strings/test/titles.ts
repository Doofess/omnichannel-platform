// The lists that hold the English strings to Title Case (S13, D521). A key that is a title but is in no list fails titles.test.ts.

/** Titles and headings: screen, window and dialog titles, card and section headings, tab names, notification titles. */
export const TITLE_KEYS: readonly string[] = [
  // existing keys that are titles, rewritten in Title Case (plan table C)
  'signIn.title', 'phone.title', 'deskPending.title', 'desk.title', 'crop.title', 'branch.choose.title', 'hours.title',
  'booking.otherConsultantTitle', 'appointments.bookTitle', 'memberAdmin.registerTitle', 'memberAdmin.activateTitle',
  'memberAdmin.deactivateTitle', 'memberAdmin.expiryTitle', 'memberAdmin.fixClientNumberTitle', 'names.editTitle',
  'details.title', 'details.editTitle', 'standing.title', 'standing.stopTitle', 'home.nextTitle', 'home.today',
  'cardEdit.title', 'visibility.title', 'branchEdit.title', 'importApproval.title', 'colour.sheetTitle',
  'colour.typeSheetTitle', 'colour.traineeSheetTitle', 'colour.coupleSheetTitle', 'colours.title', 'auth.code.title',
  'auth.pin.title', 'auth.remembered.heading', 'requests.approveTitle', 'requests.rejectTitle', 'requests.withdrawTitle',
  'requests.recent', 'prices.addTitle', 'prices.changeTitle', 'prices.retireTitle', 'staff.addTitle', 'recovery.title',
  'update.confirmTitle', 'update.startTitle', 'update.requiredTitle', 'sales.tabTotals', 'sales.tabPrices',
  'member.upcoming', 'package.kind.counselling', 'package.kind.other', 'account.details',
  // one-word and already-correct titles
  'auth.setPin.title', 'team.title', 'settings.title', 'inbox.title', 'branch.title', 'members.title', 'requests.title',
  'sales.title', 'staff.title', 'purchases.title', 'certificate.title', 'standing.slotTitle', 'tabs.home',
  'tabs.appointments', 'tabs.branch', 'tabs.inbox', 'tabs.activity', 'activity.title', 'tabs.settings', 'shell.nav.calendar', 'calendar.view.day',
  'calendar.view.week', 'calendar.view.month', 'calendar.view.list', 'appointments.upcoming', 'appointments.history',
  'branch.gallery', 'branchEdit.gallery', 'cardEdit.links', 'card.links', 'card.certificates', 'details.certificates',
  'appointments.detail', 'tours.label', 'settings.display', 'memberAdmin.section', 'standing.summary', 'desk.approve',
  'desk.decline', 'certificate.remove', 'certificate.rename', 'standing.edit', 'sales.from', 'sales.to',
  // table A keys that are titles
  'package.kind.personal', 'package.kind.couples', 'requests.kindFree', 'requests.kindFreeCouples', 'requests.kindNoCharge',
  'free.confirmTitle',
  // table D: the new title keys
  'appointments.cancelTitle', 'consultant.chooseTitle', 'consultant.changeTitle', 'duration.title', 'handoff.title',
  'appointments.moveTitle', 'handoff.confirmTitle', 'appointments.moveConfirmTitle', 'certificate.addTitle',
  'branchEdit.locationTitle', 'branch.location.removeTitle', 'partner.linkTitle', 'packages.addTitle',
  'packages.extendTitle', 'free.giveTitle', 'free.askTitle', 'purchases.historyTitle', 'reassign.title',
  'standing.addTitle', 'unlink.title', 'staff.rolesTitle', 'sessions.revokeTitle', 'tours.cancelTitle', 'tours.newTitle',
  'tours.editTitle', 'appointments.reminderTitle', 'standing.startTimeTitle', 'signIn.phoneTitle',
  'branchEdit.backgroundEdit', 'branchEdit.backgroundAdd',
];

/** Titles that are sentences, questions or greetings: kept as written. */
export const SENTENCE_TITLES: readonly string[] = [
  'pending.title', 'appointments.overlapTitle', 'auth.staffOnly.title', 'idle.title', 'staff.access.confirmTitle',
  'staff.clientMove.title', 'staff.discard.title', 'auth.remembered.forgetTitle', 'auth.remembered.forgetPhoneTitle',
  'tours.confirmCancel', 'phone.codeSentTo', 'consultant.choose', 'handoff.choose', 'greeting.morning',
  'greeting.afternoon', 'greeting.evening', 'greeting.night', 'greeting.named', 'common.loading',
];

/** A `title` attribute that is a tooltip, not a title. */
export const TOOLTIP_KEYS: readonly string[] = [
  'staff.roleLocked', 'update.available', 'appointments.hiddenBefore', 'appointments.hiddenAfter',
];

/** [button, title]: one text, two keys. The button keeps sentence case, the title takes Title Case. */
export const TITLE_PAIRS: readonly (readonly [button: string, title: string])[] = [
  ['appointments.cancelAction', 'appointments.cancelTitle'],
  ['booking.chooseConsultant', 'consultant.chooseTitle'],
  ['consultant.action', 'consultant.changeTitle'],
  ['duration.action', 'duration.title'],
  ['handoff.action', 'handoff.title'],
  ['appointments.moveAction', 'appointments.moveTitle'],
  ['handoff.confirm', 'handoff.confirmTitle'],
  ['appointments.moveConfirm', 'appointments.moveConfirmTitle'],
  ['certificate.add', 'certificate.addTitle'],
  ['branchEdit.location', 'branchEdit.locationTitle'],
  ['branch.location.remove', 'branch.location.removeTitle'],
  ['partner.link', 'partner.linkTitle'],
  ['packages.add', 'packages.addTitle'],
  ['packages.extend', 'packages.extendTitle'],
  ['free.give', 'free.giveTitle'],
  ['free.ask', 'free.askTitle'],
  ['purchases.open', 'purchases.historyTitle'],
  ['reassign.action', 'reassign.title'],
  ['standing.add', 'standing.addTitle'],
  ['unlink.action', 'unlink.title'],
  ['staff.changeRoles', 'staff.rolesTitle'],
  ['sessions.revoke', 'sessions.revokeTitle'],
  ['tours.cancel', 'tours.cancelTitle'],
  ['tours.new', 'tours.newTitle'],
  ['tours.edit', 'tours.editTitle'],
  ['appointments.reminder', 'appointments.reminderTitle'],
  ['standing.startTime', 'standing.startTimeTitle'],
  ['signIn.phoneInstead', 'signIn.phoneTitle'],
  ['appointments.bookAction', 'appointments.bookTitle'],
  ['deskPending.action', 'deskPending.title'],
];
