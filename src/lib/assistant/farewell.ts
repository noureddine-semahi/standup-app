// STAN-UI-10 / STAN-SAFETY-14: a goodbye closes the Assistant when it is the whole message, with or without Stan's name.
// A longer sentence that merely contains "bye" is not one.
const BYE = "(?:bye bye|byebye|bye|goodbye|good bye|see (?:you|ya)(?: later| soon)?|adios|chao|chau|hasta luego|hasta pronto)";
const NAME = "(?:stan ding|stan|ding)";
// How speech recognition has been seen (or is likely) to hear "bye Ding" and "bye Stan" as other words.
const MISHEARD = "(?:biding|bye din|by ding|buy ding|bystand|bye stand|by stand|by stan|buy stan)";
const FAREWELL = new RegExp(
  `^(?:(?:ok|okay|alright|all right|thanks|thank you|gracias|vale) )?(?:${BYE}(?: ${NAME})?(?: for now)?|${NAME} ${BYE}|${MISHEARD})$`
);

export function isFarewell(input: string): boolean {
  const text = input
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z]+/g, " ")
    .trim();
  return FAREWELL.test(text);
}
