/**
 * What a member's passkey signs to make a phone ring for them. It names the
 * pot, the member and the phone, so the signature is no use for anything else.
 */
export const ringRequest = (pot: string, member: string, phone: string) =>
  `Carepot may ring this phone.\npot ${pot}\nmember ${member}\nphone ${phone}`;
