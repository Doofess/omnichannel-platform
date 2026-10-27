import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking, StyleSheet } from 'react-native';
import { AppointmentDetail } from '../../src/appointments/AppointmentDetail';
import { expectSuccess, he, renderScreen, whenLine } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, memberTrainerWithId, memberWithId } from './fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const open = jest.spyOn(Linking, 'openURL');
const START = '2026-10-27T07:00:00Z';

async function asRole(role: 'member' | 'trainer') {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
}

beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
  open.mockReset();
  open.mockResolvedValue(undefined as never);
});

it('member detail shows message-trainer and no move or cancel', async () => {
  await asRole('member');
  mockApi.appointment.mockResolvedValue(appt('a1', START, { allowed_actions: ['contact'] }));
  mockApi.appointmentContact.mockResolvedValue({ destination: 'trainer', whatsapp_url: 'https://wa.me/972500000001' });
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  const btn = await screen.findByText(he('appointments.messageTrainer'));
  expect(screen.queryByTestId('cancel-open')).toBeNull();
  expect(screen.queryByTestId('move-open')).toBeNull();
  await fireEvent.press(btn);
  await waitFor(() => expect(open).toHaveBeenCalledWith('https://wa.me/972500000001'));
  expect(mockApi.appointmentContact).toHaveBeenCalledWith(PILOT_BRANCH, 'a1', 'member');
});

it('trainer detail shows the WhatsApp reminder and the not-delivery note after opening', async () => {
  await asRole('trainer');
  mockApi.appointment.mockResolvedValue(appt('a1', START, { allowed_actions: ['prepared_reminder'] }));
  mockApi.preparedReminder.mockResolvedValue({
    whatsapp_url: 'https://wa.me/972500000002?text=x',
    prepared_text: 'x',
    delivery_status: 'not_sent',
  });
  await renderScreen(<AppointmentDetail id="a1" />, memberTrainerWithId);
  expect(screen.queryByText(he('appointments.reminderOpened'))).toBeNull();
  await fireEvent.press(await screen.findByTestId('reminder-open'));
  await screen.findByText(he('appointments.reminderOpened'));
  expect(open).toHaveBeenCalledWith('https://wa.me/972500000002?text=x');
  expect(he('appointments.reminderOpened')).toBe('וואטסאפ נפתח. השליחה עצמה לא נבדקת.');
});

it('couples reminder asks which partner first', async () => {
  await asRole('trainer');
  mockApi.appointment.mockResolvedValue(
    appt('a1', START, {
      allowed_actions: ['prepared_reminder'],
      couple_id: 'c1',
      partner_member_id: 'm-partner',
      partner_display_name: 'Eli',
    }),
  );
  mockApi.preparedReminder.mockResolvedValue({ whatsapp_url: 'https://wa.me/1', prepared_text: 'x', delivery_status: 'n' });
  await renderScreen(<AppointmentDetail id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('reminder-open'));
  expect(mockApi.preparedReminder).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByTestId('reminder-partner'));
  await waitFor(() =>
    expect(mockApi.preparedReminder).toHaveBeenCalledWith(PILOT_BRANCH, 'a1', 'trainer', {
      language: 'he',
      member_id: 'm-partner',
    }),
  );
  await waitFor(() => expect(open).toHaveBeenCalledWith('https://wa.me/1'));
});

describe('the credit line of a counselling meeting', () => {
  const consultant = { staff_id: 's1', display_name: 'Noa', kind: 'consultant' };
  const view = async (over: Record<string, unknown>) => {
    mockApi.appointment.mockResolvedValue(appt('a1', START, over));
    await renderScreen(<AppointmentDetail id="a1" />, memberTrainerWithId);
    return screen.findByTestId('appt-credit');
  };
  it('says no counselling for a manager override', async () => {
    expect(await view({ provider: consultant, credit: { source: 'manager_override', returned: false } })).toHaveTextContent('ללא ייעוץ (אישור מנהל)');
  });
  it('says the counselling was returned', async () => {
    expect(await view({ provider: consultant, credit: { source: 'package', returned: true } })).toHaveTextContent('הייעוץ הוחזר');
  });
  it('keeps the workout wording for a workout', async () => {
    expect(await view({ credit: { source: 'manager_override', returned: false } })).toHaveTextContent('ללא אימון (אישור מנהל)');
  });
});

it('pressing the label of the return switch toggles it, and the row is one 44dp switch', async () => {
  mockApi.cancelAppointment.mockResolvedValue(appt('a1', START, { status: 'cancelled', version: 2 }));
  await openCancel({ provider: { staff_id: 's1', display_name: 'Noa', kind: 'consultant' } });
  const row = await screen.findByTestId('cancel-return-credit');
  expect(row.props.accessibilityRole).toBe('switch');
  expect(row.props.accessibilityState).toMatchObject({ checked: true });
  expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(44);
  await fireEvent.press(screen.getByText(he('appointments.returnCounselling')));
  expect(screen.getByTestId('cancel-return-credit').props.accessibilityState).toMatchObject({ checked: false });
  await fireEvent.changeText(screen.getByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await waitFor(() => expect(mockApi.cancelAppointment).toHaveBeenCalled());
  expect(mockApi.cancelAppointment.mock.calls[0][2]).toEqual({ expected_version: 1, confirmed: true, reason: 'sick', return_credit: false });
});

async function openCancel(over: Record<string, unknown> = {}) {
  await asRole('trainer');
  mockApi.appointment.mockResolvedValue(appt('a1', START, { allowed_actions: ['cancel'], ...over }));
  await renderScreen(<AppointmentDetail id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('cancel-open'));
}

it('cancel sends reason, confirmed true and return_credit true by default for a workout', async () => {
  mockApi.cancelAppointment.mockResolvedValue(appt('a1', START, { status: 'cancelled', version: 2 }));
  await openCancel();
  await fireEvent.changeText(await screen.findByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await waitFor(() =>
    expect(mockApi.cancelAppointment).toHaveBeenCalledWith(
      PILOT_BRANCH,
      'a1',
      { expected_version: 1, confirmed: true, reason: 'sick', return_credit: true },
      'trainer',
      { idempotencyKey: expect.any(String) },
    ),
  );
});

it('cancel of a funded consultant meeting offers the return switch, on by default', async () => {
  mockApi.cancelAppointment.mockResolvedValue(appt('a1', START, { status: 'cancelled', version: 2 }));
  await openCancel({ provider: { staff_id: 's1', display_name: 'Noa', kind: 'consultant' } });
  expect(await screen.findByTestId('cancel-return-credit')).toBeTruthy();
  expect(screen.getByText(he('appointments.returnCounselling'))).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await waitFor(() => expect(mockApi.cancelAppointment).toHaveBeenCalled());
  expect(mockApi.cancelAppointment.mock.calls[0][2]).toEqual({ expected_version: 1, confirmed: true, reason: 'sick', return_credit: true });
});

it('cancel of a legacy consultant meeting sends no return_credit and shows no switch', async () => {
  mockApi.cancelAppointment.mockResolvedValue(appt('a1', START, { status: 'cancelled', version: 2 }));
  await openCancel({ provider: { staff_id: 's1', display_name: 'Noa', kind: 'consultant' }, unfunded_legacy: true });
  await screen.findByTestId('cancel-reason');
  expect(screen.queryByTestId('cancel-return-credit')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await waitFor(() => expect(mockApi.cancelAppointment).toHaveBeenCalled());
  expect(mockApi.cancelAppointment.mock.calls[0][2]).toEqual({ expected_version: 1, confirmed: true, reason: 'sick' });
});

it('cancel VERSION_CONFLICT refetches, shows the message and keeps the reason', async () => {
  mockApi.cancelAppointment.mockRejectedValueOnce(
    new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x', currentVersion: 2 }),
  );
  await openCancel();
  mockApi.appointment.mockResolvedValue(appt('a1', START, { allowed_actions: ['cancel'], version: 2 }));
  await fireEvent.changeText(await screen.findByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await screen.findByText(errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' }));
  expect(mockApi.appointment).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId('cancel-reason').props.value).toBe('sick');
  expect(mockApi.cancelAppointment).toHaveBeenCalledTimes(1);
  // Only a new press resends, with the new version.
  mockApi.cancelAppointment.mockResolvedValue(appt('a1', START, { status: 'cancelled', version: 3 }));
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await waitFor(() => expect(mockApi.cancelAppointment).toHaveBeenCalledTimes(2));
  expect(mockApi.cancelAppointment.mock.calls[1][2]).toMatchObject({ expected_version: 2, reason: 'sick' });
});

it('cancel needs a reason', async () => {
  await openCancel();
  expect(await screen.findByTestId('cancel-confirm')).not.toBeDisabled();
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  expect(screen.getByTestId('cancel-reason-error')).toHaveTextContent(he('common.reasonRequired'));
  await fireEvent.changeText(screen.getByTestId('cancel-reason'), '   ');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  expect(screen.getByTestId('cancel-reason-error')).toBeTruthy();
  expect(mockApi.cancelAppointment).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('cancel-reason'), 'x');
  expect(screen.queryByTestId('cancel-reason-error')).toBeNull();
});

describe('hand-off and duration actions', () => {
  const workout = (over: Record<string, unknown> = {}) =>
    appt('a1', START, { allowed_actions: ['move', 'duration', 'cancel'], ...over });
  const consultant = (over: Record<string, unknown> = {}) =>
    workout({ provider: { staff_id: 's1', display_name: 'Noa', kind: 'consultant' }, ...over });
  const withRole = async (role: 'trainer' | 'manager' | 'receptionist' | 'consultant', data: unknown) => {
    await asRole(role as never);
    mockApi.appointment.mockResolvedValue(data);
    const roles = [role];
    await renderScreen(<AppointmentDetail id="a1" />, {
      ...memberTrainerWithId,
      branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
    });
    await screen.findByText('אימון אישי');
  };

  it('a trainer sees the hand-off action on a workout session and it opens the hand-off screen', async () => {
    await withRole('trainer', workout());
    await fireEvent.press(screen.getByTestId('handoff-open'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/handoff/a1');
    expect(screen.getByText(he('handoff.action'))).toBeTruthy();
    expect(he('handoff.action')).toBe('העברה למאמן אחר');
  });

  it('a manager sees the hand-off action', async () => {
    await withRole('manager', workout());
    expect(screen.getByTestId('handoff-open')).toBeTruthy();
  });

  it('no hand-off for a consultant meeting, a receptionist, or without move allowed', async () => {
    await withRole('manager', consultant());
    expect(screen.queryByTestId('handoff-open')).toBeNull();
  });

  it('no hand-off for a receptionist', async () => {
    await withRole('receptionist', workout());
    expect(screen.queryByTestId('handoff-open')).toBeNull();
  });

  it('no hand-off without move in allowed_actions', async () => {
    await withRole('trainer', workout({ allowed_actions: ['duration', 'cancel'] }));
    expect(screen.queryByTestId('handoff-open')).toBeNull();
  });

  it('the duration action shows only with duration allowed and opens the sheet', async () => {
    await withRole('trainer', workout());
    await fireEvent.press(screen.getByTestId('duration-open'));
    await screen.findByTestId('duration-sheet');
    expect(he('duration.action')).toBe('שינוי משך');
  });

  it('no duration action without duration allowed', async () => {
    await withRole('trainer', workout({ allowed_actions: ['move', 'cancel'] }));
    expect(screen.queryByTestId('duration-open')).toBeNull();
  });
});

it('a cancelled appointment closes the sheet, then opens the confirmation window with the day and time', async () => {
  const gone = appt('a1', START, { status: 'cancelled', version: 2 });
  mockApi.cancelAppointment.mockResolvedValue(gone);
  await openCancel();
  await fireEvent.changeText(await screen.findByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await expectSuccess(he('feedback.cancelled'), [whenLine(gone.starts_at, gone.ends_at)]);
  expect(screen.queryByTestId('cancel-sheet')).toBeNull();
});

it('a refused cancel shows the error banner and no confirmation window', async () => {
  mockApi.cancelAppointment.mockRejectedValue(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x', currentVersion: 2 }));
  await openCancel();
  await fireEvent.changeText(await screen.findByTestId('cancel-reason'), 'sick');
  await fireEvent.press(screen.getByTestId('cancel-confirm'));
  await screen.findByTestId('cancel-error');
  expect(screen.queryByTestId('success-modal')).toBeNull();
});
