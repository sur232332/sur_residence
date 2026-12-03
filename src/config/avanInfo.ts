import type { AmenityId } from './avanAmenities';

/** Hand-written extra info for the glass info card (not generated; verify before publishing). */
export const AMENITY_INFO: Record<AmenityId, { address: string; hours: string; note: string }> = {
  shopping: { address: 'Մարշալ Խուդյակովի փողոց, Ավան', hours: 'Ամեն օր՝ 10:00 – 22:00', note: 'Խանութներ, սուպերմարկետ և սրճարաններ մեկ հարկի տակ։' },
  daycare: { address: 'Ավան վարչական շրջան, Երևան', hours: 'Երկ – Ուրբ՝ 08:00 – 18:00', note: 'Փակ բակ, խաղահրապարակ և ընդհանուր նախադպրոցական խմբեր։' },
  hospital: { address: 'Ավան վարչական շրջան, Երևան', hours: 'Երկ – Ուրբ՝ 09:00 – 18:00', note: 'Ընդունարան, ընտանեկան բժիշկներ և ախտորոշում։' },
  square: { address: 'Ավան վարչական շրջան, Երևան', hours: 'Շուրջօրյա, ազատ մուտք', note: 'Շատրվան, զբոսուղիներ, սպորտային հրապարակներ և ստվերոտ ծառուղիներ։' },
  playground: { address: 'Ավանի պուրակ, Երևան', hours: 'Ամեն օր՝ 08:00 – 22:00', note: 'Ճոճանակներ, սահարան և կարուսել 3–12 տարեկանների համար։' },
  school: { address: 'Ավան վարչական շրջան, Երևան', hours: 'Երկ – Ուրբ՝ 08:30 – 17:00', note: 'Հիմնական դպրոց՝ բակով և մարզական հարթակով։' },
  sports: { address: 'Մարշալ Բաբաջանյան 18/13, Ավան', hours: 'Ամեն օր՝ 07:00 – 23:00', note: 'Մարզասրահ, կարդիո գոտի և խմբակային մարզումներ։' },
  culture: { address: 'Մարշալ Բաբաջանյան 18/13, Ավան', hours: 'Երկ – Շաբ՝ 09:00 – 20:00', note: 'Համերգասրահ, մշակութային խմբակներ և բացօթյա մարզահրապարակով (Calisthenics) այգի։' },
};
