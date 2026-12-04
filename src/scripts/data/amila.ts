/**
 * MKA Oyo State Aamila list for the current imarah.
 *
 * Source: "UPDATED OYO ILAQA AMILA LIST.pdf" (76 officers). `sn` is the
 * serial number on that list and becomes the officer's attendance code
 * (S/N 28 -> MKA-OYO-028), so the printed list doubles as a code sheet.
 *
 * Names and positions are as printed. Two Dila spellings were normalised to
 * match the rest of the list: "Omi Adio" -> "Omi-Adio" (S/N 32) and
 * "Ikoyi Ogbomoso" -> "Ikoyile Ogbomoso" (S/N 54). "Oluyole" (S/N 27, 72) is
 * kept as printed because it may be a different Dila from "Oluyole Ona Ara".
 *
 * `formerly` links a returning officer whose name was spelt differently on
 * the 2025/2026 list to their existing record (confirmed same person).
 *
 * For the next imarah, replace IMARAH and AMILA and run
 * `npm run seed:officers` (dry run) then `npm run seed:officers -- --apply`.
 */

export const IMARAH = {
  // MKAN year runs November to October.
  label: "2026/2027",
  startDate: "2026-11-01",
};

export interface AmilaEntry {
  sn: number;
  name: string;
  position: string;
  dila: string;
  // Spelling on the previous list, when it differs, so the returning
  // officer's existing record (and attendance history) is reused.
  formerly?: string;
}

export const AMILA: AmilaEntry[] = [
  { sn: 1, name: "Uthman Mubarak", position: "State Qaid", dila: "Monatan" },
  { sn: 2, name: "Abdullah Bashir", position: "Naib State Qaid (Admin)", dila: "Monatan" },
  { sn: 3, name: "Adeitan Mustopha", position: "Naib State Qaid (Special Duties)", dila: "Coca-Cola" },
  { sn: 4, name: "Abdusalam Abdulrhamon", position: "Naib State Qaid (Special Duties)", dila: "Oyo" },
  { sn: 5, name: "Lawal Hammed", position: "Mutamad (General Secretary)", dila: "Oyo" },
  { sn: 6, name: "Tajudeen Abdulazeez", position: "Naib Mutamad", dila: "Ibadan" },
  { sn: 7, name: "Badmus Abdul Wajud", position: "Naib Mutamad", dila: "Monatan" , formerly: "Badmus Abdul Wadud" },
  { sn: 8, name: "Abdulraheem Abdul Lateef", position: "Naib Mutamad", dila: "Omi-Adio" },
  { sn: 9, name: "Oladejo Abdulhameed", position: "Muavin Qaid Rishtanata", dila: "Akinyele" },
  { sn: 10, name: "Adebisi Lukman", position: "Muavin Qaid Rishtanata", dila: "Monatan" },
  { sn: 11, name: "Adeagbo Hammed", position: "Nazim Khidmat-E-Khalq", dila: "Coca-Cola" },
  { sn: 12, name: "Adeyemi Abdulazeez", position: "Naib Nazim Khidmat-E-Khalq", dila: "Akinyele" },
  { sn: 13, name: "Muideen Oladokun", position: "Naib Nazim Khidmat-E-Khalq", dila: "Apata" },
  { sn: 14, name: "Alatoye Abdulrazaq", position: "Naib Nazim Khidmat-E-Khalq", dila: "Monatan" },
  { sn: 15, name: "Hussein Abdul Roqib", position: "Naib Nazim Khidmat-E-Khalq", dila: "Oyo" },
  { sn: 16, name: "Missionary Aliy Abdulrasheed", position: "Nazim Tarbiyyah", dila: "Omi-Adio" , formerly: "Aliy Abduur Rasheed" },
  { sn: 17, name: "Akinwande Abdul Fatai", position: "Naib Nazim Tarbiyyah", dila: "Apata" , formerly: "Akinwande Abdul Fatah" },
  { sn: 18, name: "Bayonle Naheem", position: "Naib Nazim Tarbiyyah", dila: "Omi-Adio" , formerly: "Bayonle Naeem" },
  { sn: 19, name: "Habeebullah Adedeji", position: "Nazim Taleem", dila: "Ibadan" },
  { sn: 20, name: "Badmus Isa", position: "Naib Nazim Taleem", dila: "Oluyole Ona Ara" },
  { sn: 21, name: "Adeleke Mahmud", position: "Naib Nazim Taleem", dila: "Apata" },
  { sn: 22, name: "Lawal Abdul Rofeeq", position: "Naib Nazim Taleem", dila: "Coca-Cola" },
  { sn: 23, name: "Onaolapo Ridwan", position: "Nazim Atfal", dila: "Akinyele" },
  { sn: 24, name: "Adetoro Abdul Salam", position: "Naib Nazim Atfal", dila: "Omi-Adio" },
  { sn: 25, name: "Abdulazeez Zainu Abideen", position: "Naib Nazim Atfal", dila: "Monatan" },
  { sn: 26, name: "Akano Musodiq", position: "Naib Nazim Atfal", dila: "Apata" },
  { sn: 27, name: "Apooyin Idris", position: "Naib Nazim Atfal", dila: "Oluyole" },
  { sn: 28, name: "Olajide Qahar", position: "Nazim Tajneed", dila: "Ikoyile Ogbomoso" , formerly: "Olajide Abdul Qahhar" },
  { sn: 29, name: "Saheed Azeez", position: "Naib Nazim Tajneed", dila: "Apata" },
  { sn: 30, name: "Yusuf Mahmud", position: "Naib Nazim Tajneed", dila: "Ikoyile Ogbomoso" },
  { sn: 31, name: "Ajao Habeebullah", position: "Nazim San'at-O-Tijarat", dila: "Oluyole Ona Ara" , formerly: "Ajao Habeeb" },
  { sn: 32, name: "Oseni Taofeek", position: "Naib Nazim San'at-O-Tijarat", dila: "Omi-Adio" },
  { sn: 33, name: "Tohir Alabi", position: "Naib Nazim San'at-O-Tijarat", dila: "Apata" },
  { sn: 34, name: "Folarin Abdul Rahman", position: "Naib Nazim San'at-O-Tijarat", dila: "Oyo" },
  { sn: 35, name: "Sulaimon Saheed", position: "Nazim Umumi", dila: "Oluyole Ona Ara" , formerly: "Sulaiman Saheed" },
  { sn: 36, name: "Ajimoti Qoreeb", position: "Naib Nazim Umumi", dila: "Akinyele" , formerly: "Ajimoti Qareeb" },
  { sn: 37, name: "Ajetunmobi Abdulsomad", position: "Naib Nazim Umumi", dila: "Omi-Adio" , formerly: "Ajetunmobi Abdul Samad" },
  { sn: 38, name: "Abdullah Bisiriyu", position: "Naib Nazim Umumi", dila: "Apata" },
  { sn: 39, name: "Hamzat Ahmad", position: "Naib Nazim Umumi", dila: "Oyo" },
  { sn: 40, name: "Olayode Ahmed", position: "Nazim Umur Talab", dila: "Monatan" , formerly: "Olayode Hammed" },
  { sn: 41, name: "Abdullah Ayatullah", position: "Naib Nazim Umur Talab", dila: "Ibadan" },
  { sn: 42, name: "Badmus Waliyullah", position: "Naib Nazim Umur Talab", dila: "Monatan" },
  { sn: 43, name: "Missionary Nafiu Umar", position: "Nazim Nau Mubai'een", dila: "Monatan" },
  { sn: 44, name: "Ajayi Toafeek", position: "Naib Nazim Nau Mubai'een", dila: "Ashipa" , formerly: "Ajayi Taofeek" },
  { sn: 45, name: "Hassan Lukman", position: "Nazim Wakariamo", dila: "Omi-Adio" },
  { sn: 46, name: "Adebiyi Sulaimon", position: "Naib Nazim Wakariamo", dila: "Ibadan" , formerly: "Adebiyi Sulaiman" },
  { sn: 47, name: "Ajala Abdullah", position: "Naib Nazim Wakariamo", dila: "Ibadan" },
  { sn: 48, name: "Abdul Ganiy Apooyin", position: "Naib Nazim Wakariamo", dila: "Omi-Adio" },
  { sn: 49, name: "Mulvi Naeem Ahmad", position: "Nazim Tabligh", dila: "Monatan" },
  { sn: 50, name: "Yusuf Abdul Rokeeb", position: "Naib Nazim Tabligh", dila: "Coca-Cola" , formerly: "Yusuff Abdul Raqeeb" },
  { sn: 51, name: "Missionary Yasir Adejumo", position: "Naib Nazim Tabligh", dila: "Apata" },
  { sn: 52, name: "Alabi Waliyullah", position: "Naib Nazim Tabligh", dila: "Monatan" },
  { sn: 53, name: "Adebimpe Qazeem", position: "Nazim Waqfu Jaidid", dila: "Apata" },
  { sn: 54, name: "Ogunrinde Abdulmalik", position: "Nazim Tahriq Jaidid", dila: "Ikoyile Ogbomoso" },
  { sn: 55, name: "Ekundayo Sodiq", position: "Muhasib (Financial Secretary)", dila: "Coca-Cola" },
  { sn: 56, name: "Onoade Awwal", position: "Nazim Waqfu Nau", dila: "Apata" },
  { sn: 57, name: "Aliy Yusuf", position: "NYCN", dila: "Ibadan" , formerly: "Aliu Yusuf" },
  { sn: 58, name: "Odunola Abdusalam", position: "Naib NYCN", dila: "Coca-Cola" },
  { sn: 59, name: "Bakare Abduhafeez", position: "Nazim Maal", dila: "Ashipa" , formerly: "Bakare Abdul Afeez" },
  { sn: 60, name: "Babalola Sheriff", position: "Naib Nazim Maal", dila: "Ibadan" },
  { sn: 61, name: "Akinwande Ibrahim", position: "Naib Nazim Maal", dila: "Apata" },
  { sn: 62, name: "Rofiq Fehintola", position: "Naib Nazim Maal", dila: "Monatan" },
  { sn: 63, name: "Apooyin Toyeeb", position: "Nazim Isha'at (Publication)", dila: "Oluyole Ona Ara" , formerly: "Apooyin Toheeb" },
  { sn: 64, name: "Adenekan Abdulganiy", position: "Naib Nazim Isha'at (Publication)", dila: "Ikoyile Ogbomoso", formerly: "Adenekan Abdul Ganiyy" }, // moved Dila from Ibadan
  { sn: 65, name: "Akanbi Baqi", position: "Naib Nazim Isha'at (Publication)", dila: "Apata" },
  { sn: 66, name: "Rokeeb Abdulrazaq", position: "Naib Nazim Isha'at (Publication)", dila: "Omi-Adio" },
  { sn: 67, name: "Moronranti Toyeeb", position: "Nazim Isha'at (Audio Visual)", dila: "Oluyole Ona Ara" , formerly: "Morohunranti Toyeeb" },
  { sn: 68, name: "Akinreti Mahmud", position: "Naib Nazim Isha'at (Audio Visual)", dila: "Monatan" },
  { sn: 69, name: "Adeyemi Wakeel", position: "Naib Nazim Isha'at (Audio Visual)", dila: "Monatan" , formerly: "Adeyemi Abdul Wakeel" },
  { sn: 70, name: "Olasinde Muideen", position: "Nazim Sehat-E-Jismani", dila: "Monatan" },
  { sn: 71, name: "Salahudeen Abdulfatai", position: "Naib Nazim Sehat-E-Jismani", dila: "Oyo" , formerly: "Salaudeen Abdul Fatai" },
  { sn: 72, name: "Oladiti Ibrahim", position: "Naib Nazim Sehat-E-Jismani", dila: "Oluyole" },
  { sn: 73, name: "Dr. Fehintola Abdul Basit", position: "Naib Nazim Sehat-E-Jismani (Health)", dila: "Monatan" },
  { sn: 74, name: "Alhaji Apooyin Abdulmujeeb", position: "Murabbi Atfal", dila: "Omi-Adio" },
  { sn: 75, name: "Lawal Abdulrasheed", position: "MGQs", dila: "Monatan" },
  { sn: 76, name: "Adeniran Abdul Gafar", position: "CAREC", dila: "Ibadan" , formerly: "Adeniran Abdul Gaffar" },
];
