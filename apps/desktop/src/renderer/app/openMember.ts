import { createContext, useContext } from 'react';

/** Opens a member on the Members section. The Shell provides it; outside a Shell it does nothing. */
export const OpenMemberContext = createContext<(memberId: string) => void>(() => {});
export const useOpenMember = () => useContext(OpenMemberContext);
