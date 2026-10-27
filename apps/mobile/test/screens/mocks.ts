// Shared test doubles for the onboarding screens. `jest.mock` factories in each test file pull these in lazily.

export const PILOT_BRANCH = '11111111-1111-4111-8111-111111111111';

export const mockSession = { access_token: 'tok', user: { id: 'u1' } };

export const mockSupabase = {
  auth: {
    getSession: jest.fn(async () => ({ data: { session: mockSession }, error: null })),
    onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
    signOut: jest.fn(async () => ({ error: null })),
    signInWithPassword: jest.fn(),
    signUp: jest.fn(),
    resetPasswordForEmail: jest.fn(),
    setSession: jest.fn(),
    refreshSession: jest.fn(),
  },
};

export const mockApi = {
  me: jest.fn(),
  authConfiguration: jest.fn(),
  putSignupProfile: jest.fn(),
  startPhoneChallenge: jest.fn(),
  verifyPhoneChallenge: jest.fn(),
  checkAdmission: jest.fn(),
  openDeskRequest: jest.fn(),
  withdrawDeskRequest: jest.fn(),
  listDeskRequests: jest.fn(),
  approveDeskRequest: jest.fn(),
  declineDeskRequest: jest.fn(),
  notifications: jest.fn(),
  notification: jest.fn(),
  markNotificationRead: jest.fn(),
  patchPreferences: jest.fn(),
  signOut: jest.fn(),
  publicBranch: jest.fn(),
  team: jest.fn(),
  card: jest.fn(),
  myCard: jest.fn(),
  myColours: jest.fn(),
  observances: jest.fn(),
  setTypeColour: jest.fn(),
  setAppointmentColour: jest.fn(),
  saveCard: jest.fn(),
  addCertificate: jest.fn(),
  patchCertificate: jest.fn(),
  removeCertificate: jest.fn(),
  setVisibility: jest.fn(),
  reserveUpload: jest.fn(),
  saveBranchInfo: jest.fn(),
  saveBranchLocation: jest.fn(),
  saveBranchGallery: jest.fn(),
  appointmentTypes: jest.fn(),
  providers: jest.fn(),
  availability: jest.fn(),
  appointments: jest.fn(),
  calendar: jest.fn(),
  appointmentsInRange: jest.fn(),
  appointment: jest.fn(),
  appointmentContact: jest.fn(),
  preparedReminder: jest.fn(),
  members: jest.fn(),
  member: jest.fn(),
  book: jest.fn(),
  moveAppointment: jest.fn(),
  cancelAppointment: jest.fn(),
  changeDuration: jest.fn(),
  couple: jest.fn(),
  createCoupleRequest: jest.fn(),
  withdrawCoupleRequest: jest.fn(),
  deskAnswerCoupleRequest: jest.fn(),
  myCoupleRequests: jest.fn(),
  confirmCoupleRequest: jest.fn(),
  declineCoupleRequest: jest.fn(),
  unlinkCouple: jest.fn(),
  reassignTrainer: jest.fn(),
  listPackages: jest.fn(),
  createPackage: jest.fn(),
  extendPackageExpiry: jest.fn(),
  consultantAssignments: jest.fn(),
  reassignConsultant: jest.fn(),
  standingSeries: jest.fn(),
  createSeries: jest.fn(),
  changeSeries: jest.fn(),
  stopSeries: jest.fn(),
};

let keyCounter = 0;
export const nextKey = () => `test-key-${String(++keyCounter).padStart(8, '0')}`;

export const envMock = {
  pilotBranchId: () => PILOT_BRANCH,
  googleSignInEnabled: () => false,
  appleSignInEnabled: () => false,
};

export function resetMocks() {
  keyCounter = 0;
  for (const fn of [...Object.values(mockSupabase.auth), ...Object.values(mockApi)]) {
    (fn as jest.Mock).mockReset();
  }
  mockSupabase.auth.getSession.mockImplementation(async () => ({ data: { session: mockSession }, error: null }));
  mockSupabase.auth.onAuthStateChange.mockImplementation(() => ({
    data: { subscription: { unsubscribe: jest.fn() } },
  }));
  mockSupabase.auth.signOut.mockImplementation(async () => ({ error: null }));
  mockApi.listPackages.mockResolvedValue([]);
  mockApi.observances.mockResolvedValue({ observances: [] });
  mockApi.myCoupleRequests.mockResolvedValue([]);
  mockApi.authConfiguration.mockResolvedValue({
    signup_methods: ['google', 'email_password'],
    passkey_supported: false,
    phone_code_digits: 6,
  });
}
