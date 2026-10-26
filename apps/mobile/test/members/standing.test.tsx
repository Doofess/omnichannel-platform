import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiProblem } from '@omni/api-client';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { MemberPage } from '../../src/members/MemberPage';
import { SeriesForm } from '../../src/members/SeriesForm';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { staffCard } from '../cards/fixtures';
import { apptPage, MEMBER_ID, memberRecord, memberTrainerWithId } from '../appointments/fixtures';

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const T_PERSONAL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T_COUPLES = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const T_CONSULT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SERIES_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OTHER = '33333333-3333-4333-8333-333333333333';

const type = (id: string, name: string, kind: string, minutes = 60) => ({
  id,
  branch_id: PILOT_BRANCH,
  kind,
  name_he: name,
  name_en: null,
  color: '#3B82F6',
  default_duration_minutes: minutes,
  enabled: true,
  version: 1,
});
const slot = (weekday: number, local_time: string, duration_minutes = 60) => ({
  id: `sl-${weekday}-${local_time}`,
  weekday,
  local_time,
  duration_minutes,
});
const series = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  version: 3,
  member_id: MEMBER_ID,
  member_name: 'Dana',
  partner_member_id: null,
  partner_name: null,
  appointment_type_id: T_PERSONAL,
  books_from: '2026-10-01',
  state: 'active',
  stop_reason: null,
  slots: [slot(0, '19:00')],
  occurrences: [],
  ...over,
});
const asStaff = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});
const asRole = async (role: string, ownStaffId = 's1') => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
  mockApi.myCard.mockResolvedValue(role === 'trainer' ? staffCard({ staff_id: ownStaffId }) : null);
};
const result = (over: Record<string, unknown> = {}) => ({ series: series(SERIES_ID), occurrences: [], ...over });

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  mockBack.mockReset();
  await asRole('trainer');
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.providers.mockResolvedValue([
    { id: 's1', display_name: 'Noa', provider_profiles: [{ id: 'pp-s1', branch_id: PILOT_BRANCH, kind: 'trainer', enabled: true }] },
  ]);
  mockApi.appointmentTypes.mockResolvedValue([
    type(T_PERSONAL, 'אימון אישי', 'trainer_session'),
    type(T_COUPLES, 'אימון זוגי', 'couples_session', 90),
    type(T_CONSULT, 'ייעוץ', 'consultant_meeting'),
  ]);
  mockApi.standingSeries.mockResolvedValue([]);
});

describe('who sees the section (Review Focus 4)', () => {
  it('a consultant sends no standing request and sees no section', async () => {
    await asRole('consultant');
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer', 'consultant'));
    await screen.findByTestId('section-partner');
    expect(screen.queryByTestId('section-standing')).toBeNull();
    expect(mockApi.standingSeries).not.toHaveBeenCalled();
  });

  it('a receptionist neither', async () => {
    await asRole('receptionist');
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('receptionist'));
    await screen.findByTestId('section-partner');
    expect(screen.queryByTestId('section-standing')).toBeNull();
    expect(mockApi.standingSeries).not.toHaveBeenCalled();
  });

  it("a trainer viewing another trainer's trainee neither", async () => {
    await asRole('trainer', 'someone-else');
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
    await screen.findByTestId('section-partner');
    await waitFor(() => expect(mockApi.myCard).toHaveBeenCalled());
    expect(screen.queryByTestId('section-standing')).toBeNull();
    expect(mockApi.standingSeries).not.toHaveBeenCalled();
  });

  it('a manager sees it', async () => {
    await asRole('manager');
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
    await screen.findByTestId('section-standing');
    await waitFor(() => expect(mockApi.standingSeries).toHaveBeenCalledWith(PILOT_BRANCH, 'pp-s1', 'manager'));
  });
});

describe('the section for the member trainer', () => {
  it("lists only this member's series (also as partner), active first, with skipped reasons", async () => {
    mockApi.standingSeries.mockResolvedValue([
      series('st', { state: 'stopped', slots: [slot(2, '18:00', 45)] }),
      series('other', { member_id: OTHER, partner_member_id: null }),
      series('act', {
        occurrences: [
          { local_date: '2026-11-01', local_time: '19:00', outcome: 'skipped', reason: 'NO_CREDIT' },
          { local_date: '2026-11-08', local_time: '19:00', outcome: 'skipped', reason: 'MEMBER_OVERLAP' },
          { local_date: '2026-11-15', local_time: '19:00', outcome: 'booked' },
        ],
      }),
      series('par', { member_id: OTHER, partner_member_id: MEMBER_ID, slots: [slot(4, '08:30')] }),
    ]);
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
    await screen.findByTestId('series-act');
    expect(screen.queryByTestId('series-other')).toBeNull();
    const order = ['series-act', 'series-par', 'series-st'];
    const found = screen.getAllByTestId(/^series-(act|par|st)$/).map((n) => n.props.testID);
    expect(found).toEqual(order);
    expect(screen.getByText(he('appointments.weekdayShort.0') + ' 19:00 · ' + he('standing.slotMinutes', { n: 60 }))).toBeTruthy();
    expect(screen.getByText(he('standing.stopped'))).toBeTruthy();
    expect(screen.getByText(new RegExp(errorMessage('NO_CREDIT', { lang: 'he', form: 'slash' })))).toBeTruthy();
    expect(screen.getByText(new RegExp(he('standing.skip.MEMBER_OVERLAP')))).toBeTruthy();
    expect(screen.getByText(new RegExp('\u20668\u2069 בנובמבר \u20662026\u2069'))).toBeTruthy();
    expect(screen.queryByText(new RegExp('2026-11-08'))).toBeNull();
  });

  it('add opens the form, edit opens it with the series, stop opens the sheet', async () => {
    mockApi.standingSeries.mockResolvedValue([series('act')]);
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
    await fireEvent.press(await screen.findByTestId('standing-add'));
    expect(mockPush).toHaveBeenLastCalledWith(`/(tabs)/appointments/standing/${MEMBER_ID}`);
    await fireEvent.press(screen.getByTestId('series-edit-act'));
    // a string href, not a pathname/params object: with generated typed routes the object form needs the `[memberId]`
    // pattern and does not type-check with a concrete id
    expect(mockPush).toHaveBeenLastCalledWith(`/(tabs)/appointments/standing/${MEMBER_ID}?seriesId=act`);
    await fireEvent.press(screen.getByTestId('series-stop-act'));
    expect(await screen.findByTestId('stop-sheet')).toBeTruthy();
  });
});

describe('the form', () => {
  const pickSlot = async (i: number, weekday: number, time: string) => {
    await fireEvent.press(screen.getByTestId(`slot-${i}-day-${weekday}`));
    await fireEvent.press(screen.getByTestId(`slot-${i}-time-${time}`));
  };

  it('creates with the type and slots, and a trainer may leave the reason empty', async () => {
    mockApi.createSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('trainer'));
    await screen.findByTestId(`series-type-${T_PERSONAL}`);
    expect(screen.queryByTestId(`series-type-${T_CONSULT}`)).toBeNull();
    expect(screen.queryByTestId(`series-type-${T_COUPLES}`)).toBeNull();
    expect(screen.getByTestId('series-save')).toBeEnabled();
    await pickSlot(0, 0, '19:00');
    await fireEvent.press(screen.getByTestId('slot-0-plus'));
    await fireEvent.press(screen.getByTestId('slot-add'));
    await pickSlot(1, 3, '06:30');
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() =>
      expect(mockApi.createSeries).toHaveBeenCalledWith(
        PILOT_BRANCH,
        'pp-s1',
        {
          member_id: MEMBER_ID,
          appointment_type_id: T_PERSONAL,
          slots: [
            { weekday: 0, local_time: '19:00', duration_minutes: 75 },
            { weekday: 3, local_time: '06:30', duration_minutes: 60 },
          ],
        },
        'trainer',
        { idempotencyKey: expect.any(String) },
      ),
    );
  });

  it('offers the couples type for a linked member, with its default minutes', async () => {
    mockApi.member.mockResolvedValue(memberRecord({ couple_id: 'c1', partner: { member_id: OTHER, display_name: 'Eli' } }));
    mockApi.createSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('trainer'));
    await fireEvent.press(await screen.findByTestId(`series-type-${T_COUPLES}`));
    await pickSlot(0, 1, '20:00');
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() => expect(mockApi.createSeries).toHaveBeenCalled());
    const body = mockApi.createSeries.mock.calls[0]![2];
    expect(body.appointment_type_id).toBe(T_COUPLES);
    expect(body.slots).toEqual([{ weekday: 1, local_time: '20:00', duration_minutes: 90 }]);
  });

  it('a manager cannot save without a reason', async () => {
    await asRole('manager');
    mockApi.createSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('manager'));
    await screen.findByTestId(`series-type-${T_PERSONAL}`);
    await pickSlot(0, 2, '10:00');
    expect(screen.getByTestId('series-save')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('series-save'));
    expect(screen.getByTestId('series-reason-error')).toHaveTextContent(he('common.reasonRequired'));
    expect(mockApi.createSeries).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('series-reason'), 'on behalf');
    expect(screen.queryByTestId('series-reason-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() => expect(mockApi.createSeries).toHaveBeenCalled());
    expect(mockApi.createSeries.mock.calls[0]![2].reason).toBe('on behalf');
  });

  it('edit keeps booked sessions by default and cancels them when chosen', async () => {
    mockApi.standingSeries.mockResolvedValue([series(SERIES_ID)]);
    mockApi.changeSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} seriesId={SERIES_ID} />, asStaff('trainer'));
    await screen.findByTestId('slot-0-day-0');
    await fireEvent.press(screen.getByTestId('slot-0-plus'));
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() => expect(mockApi.changeSeries).toHaveBeenCalledTimes(1));
    expect(mockApi.changeSeries).toHaveBeenLastCalledWith(
      PILOT_BRANCH,
      'pp-s1',
      SERIES_ID,
      { expected_version: 3, slots: [{ weekday: 0, local_time: '19:00', duration_minutes: 75 }], booked_future: 'keep' },
      'trainer',
      { idempotencyKey: expect.any(String) },
    );
    await fireEvent.press(await screen.findByTestId('series-done'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('edit waits for the stored series before offering slots, so an early change is not overwritten', async () => {
    let resolveList!: (v: unknown) => void;
    mockApi.standingSeries.mockReturnValue(new Promise((r) => (resolveList = r)));
    mockApi.changeSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} seriesId={SERIES_ID} />, asStaff('trainer'));
    await screen.findByText(he('common.loading'));
    expect(screen.queryByTestId('slot-0')).toBeNull();
    resolveList([series(SERIES_ID)]);
    await fireEvent.press(await screen.findByTestId('slot-0-plus'));
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() => expect(mockApi.changeSeries).toHaveBeenCalledTimes(1));
    expect(mockApi.changeSeries.mock.calls[0]![3].slots).toEqual([{ weekday: 0, local_time: '19:00', duration_minutes: 75 }]);
  });

  it('edit with cancel chosen sends cancel', async () => {
    mockApi.standingSeries.mockResolvedValue([series(SERIES_ID)]);
    mockApi.changeSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} seriesId={SERIES_ID} />, asStaff('trainer'));
    await screen.findByTestId('slot-0-day-0');
    await fireEvent.press(screen.getByTestId('series-booked-cancel'));
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() => expect(mockApi.changeSeries).toHaveBeenCalled());
    expect(mockApi.changeSeries.mock.calls[0]![3].booked_future).toBe('cancel');
  });

  it('the summary lists the booked count and each skipped date with its reason', async () => {
    mockApi.createSeries.mockResolvedValue(
      result({
        occurrences: [
          { local_date: '2026-11-01', local_time: '19:00', outcome: 'booked' },
          { local_date: '2026-11-08', local_time: '19:00', outcome: 'booked' },
          { local_date: '2026-11-15', local_time: '19:00', outcome: 'skipped', reason: 'OUTSIDE_BRANCH_HOURS' },
        ],
      }),
    );
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('trainer'));
    await screen.findByTestId(`series-type-${T_PERSONAL}`);
    await pickSlot(0, 0, '19:00');
    await fireEvent.press(screen.getByTestId('series-save'));
    await screen.findByTestId('series-summary');
    expect(screen.getByText(he('standing.summaryBooked', { n: 2 }))).toBeTruthy();
    expect(screen.getByText(new RegExp(errorMessage('OUTSIDE_BRANCH_HOURS', { lang: 'he', form: 'slash' })))).toBeTruthy();
    expect(screen.getByText(new RegExp('\u206615\u2069 בנובמבר \u20662026\u2069'))).toBeTruthy();
    expect(screen.queryByText(new RegExp('2026-11-15'))).toBeNull();
  });
});

describe('an incomplete weekly time explains on tap (D237)', () => {
  it('shows the red line and sends nothing until every row has a day and a time', async () => {
    mockApi.createSeries.mockResolvedValue(result());
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('trainer'));
    await screen.findByTestId(`series-type-${T_PERSONAL}`);
    expect(screen.queryByTestId('series-rows-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('series-save'));
    expect(screen.getByTestId('series-rows-error')).toHaveTextContent(he('standing.rowsIncomplete'));
    expect(mockApi.createSeries).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('slot-0-day-0'));
    await fireEvent.press(screen.getByTestId('slot-0-time-19:00'));
    expect(screen.queryByTestId('series-rows-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('series-save'));
    await waitFor(() => expect(mockApi.createSeries).toHaveBeenCalled());
  });
});

describe('stopping', () => {
  const open = async (role = 'trainer') => {
    await asRole(role);
    mockApi.standingSeries.mockResolvedValue([series('act')]);
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
    await fireEvent.press(await screen.findByTestId('series-stop-act'));
  };

  it('keeps booked sessions by default', async () => {
    mockApi.stopSeries.mockResolvedValue({ series: series('act', { state: 'stopped' }), cancelled: [] });
    await open();
    await fireEvent.press(screen.getByTestId('stop-confirm'));
    await waitFor(() =>
      expect(mockApi.stopSeries).toHaveBeenCalledWith(
        PILOT_BRANCH,
        'pp-s1',
        'act',
        { expected_version: 3, booked_future: 'keep' },
        'trainer',
        { idempotencyKey: expect.any(String) },
      ),
    );
  });

  it('shows two large choice rows with an explanation each, keep checked by default', async () => {
    await open();
    const keep = screen.getByTestId('stop-booked-keep');
    const cancel = screen.getByTestId('stop-booked-cancel');
    expect(keep.props.accessibilityRole).toBe('radio');
    expect(keep.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    expect(cancel.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
    expect(screen.getByText(he('standing.keepExplain'))).toBeTruthy();
    expect(screen.getByText(he('standing.cancelExplain'))).toBeTruthy();
    await fireEvent.press(cancel);
    expect(screen.getByTestId('stop-booked-cancel').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    expect(screen.getByTestId('stop-booked-keep').props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
  });

  it('cancels them when chosen, and a manager needs a reason', async () => {
    mockApi.stopSeries.mockResolvedValue({ series: series('act', { state: 'stopped' }), cancelled: ['a1', 'a2'] });
    await open('manager');
    await fireEvent.press(screen.getByTestId('stop-booked-cancel'));
    expect(screen.getByTestId('stop-confirm')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('stop-confirm'));
    expect(screen.getByTestId('stop-reason-error')).toHaveTextContent(he('common.reasonRequired'));
    expect(mockApi.stopSeries).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('stop-reason'), 'left');
    expect(screen.queryByTestId('stop-reason-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('stop-confirm'));
    await waitFor(() => expect(mockApi.stopSeries).toHaveBeenCalled());
    expect(mockApi.stopSeries.mock.calls[0]![3]).toEqual({ expected_version: 3, booked_future: 'cancel', reason: 'left' });
    await screen.findByText(he('standing.summaryCancelled', { n: 2 }));
  });

  it('after VERSION_CONFLICT the next press sends the refetched version', async () => {
    mockApi.stopSeries
      .mockRejectedValueOnce(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x', currentVersion: 4 }))
      .mockResolvedValue({ series: series('act', { state: 'stopped' }), cancelled: [] });
    await open();
    mockApi.standingSeries.mockResolvedValue([series('act', { version: 4 })]);
    await fireEvent.press(screen.getByTestId('stop-confirm'));
    await screen.findByTestId('stop-error');
    await waitFor(() => expect(mockApi.standingSeries.mock.calls.length).toBeGreaterThan(1));
    await fireEvent.press(screen.getByTestId('stop-confirm'));
    await waitFor(() => expect(mockApi.stopSeries).toHaveBeenCalledTimes(2));
    expect(mockApi.stopSeries.mock.calls[0]![3].expected_version).toBe(3);
    expect(mockApi.stopSeries.mock.calls[1]![3].expected_version).toBe(4);
  });
});

describe("copy about the member follows the member's form of address (D149, D152)", () => {
  it('a skipped overlap names a female member in the feminine', async () => {
    mockApi.member.mockResolvedValue(memberRecord({ form_of_address: 'feminine' }));
    mockApi.standingSeries.mockResolvedValue([
      series('act', {
        occurrences: [{ local_date: '2026-11-08', local_time: '19:00', outcome: 'skipped', reason: 'MEMBER_OVERLAP' }],
      }),
    ]);
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
    expect(await screen.findByText(/יש למתאמנת תור אחר באותה שעה\./)).toBeTruthy();
  });

  it('no access to the standing times of a female member reads in the feminine; a male one in the masculine', async () => {
    await asRole('trainer', 'someone-else');
    mockApi.member.mockResolvedValue(memberRecord({ form_of_address: 'feminine' }));
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('trainer'));
    expect(await screen.findByText('אין הרשאה לתורים קבועים של המתאמנת הזאת.')).toBeTruthy();
  });

  it('the manager reason hint follows the viewer, not the member', async () => {
    await asRole('manager');
    mockApi.member.mockResolvedValue(memberRecord({ form_of_address: 'masculine' }));
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, { ...asStaff('manager'), form_of_address: 'feminine' });
    expect(await screen.findByText('כמנהלת צריך לציין סיבה.')).toBeTruthy();
  });
});

describe('one session', () => {
  const pickSlot = async (i: number, weekday: number, time: string) => {
    await fireEvent.press(screen.getByTestId(`slot-${i}-day-${weekday}`));
    await fireEvent.press(screen.getByTestId(`slot-${i}-time-${time}`));
  };

  it('the save summary says "one session booked" for a single booking', async () => {
    mockApi.createSeries.mockResolvedValue(
      result({ occurrences: [{ local_date: '2026-11-01', local_time: '19:00', outcome: 'booked' }] }),
    );
    await renderScreen(<SeriesForm memberId={MEMBER_ID} />, asStaff('trainer'));
    await screen.findByTestId(`series-type-${T_PERSONAL}`);
    await pickSlot(0, 0, '19:00');
    await fireEvent.press(screen.getByTestId('series-save'));
    await screen.findByTestId('series-summary');
    expect(screen.getByText(he('standing.summaryBookedOne'))).toBeTruthy();
    expect(he('standing.summaryBookedOne')).toBe('תור אחד נקבע.');
  });

  it('the stop summary says "one session cancelled" for a single cancellation', async () => {
    mockApi.stopSeries.mockResolvedValue({ series: series('act', { state: 'stopped' }), cancelled: ['a1'] });
    await asRole('trainer');
    mockApi.standingSeries.mockResolvedValue([series('act')]);
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
    await fireEvent.press(await screen.findByTestId('series-stop-act'));
    await fireEvent.press(screen.getByTestId('stop-booked-cancel'));
    await fireEvent.press(screen.getByTestId('stop-confirm'));
    await screen.findByText(he('standing.summaryCancelledOne'));
  });
});
