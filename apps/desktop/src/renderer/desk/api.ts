// Desk reads and writes go through the appointment wrappers: one wrapper per window.desktop.api method.
export { approveDeskRequest, declineDeskRequest, listDeskRequests } from '../appointments/api';
export { fetchCalendar } from '../calendar/api';
