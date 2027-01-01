/**
 * The public keys that template catalogues may be signed with, as PEM. The private key belongs to the repository
 * stellwerk-templates, which says in its README how a key is made and how it is changed: the new one is added here next
 * to the old one first, and the old one is taken out a few releases later.
 *
 * Without a key no catalogue can be fetched or loaded from a file. The templates that come with a release are there
 * nevertheless.
 */
export const TEMPLATE_KEYS: string[] = [
  // 5c866753058afca8, since 01.01.2027
  `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAcMCZn7RAU9kQWr1byJP1SFwYBBPKhcLsPXA6oRhmUNo=
-----END PUBLIC KEY-----`,
];
