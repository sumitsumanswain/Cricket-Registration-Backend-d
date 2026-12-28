import Registration from "../models/Registration.js";
import RegistrationCounter from "../models/RegistrationCounter.js";

const COUNTER_ID = "registrationNumber";

export function padRegistrationNumber(number) {
  const numericValue = Number.parseInt(String(number), 10);
  if (!Number.isInteger(numericValue) || numericValue < 1) return "REG-0001";
  return `REG-${String(numericValue).padStart(4, "0")}`;
}

export async function allocateRegistrationNumber(session) {
  await ensureRegistrationNumbers();
  const counter = await RegistrationCounter.findOneAndUpdate(
    { _id: COUNTER_ID },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) },
  );
  return padRegistrationNumber(counter.sequence);
}

export async function ensureRegistrationNumbers() {
  const registrations = await Registration.find()
    .sort({ createdAt: 1, _id: 1 })
    .select("_id registrationNumber")
    .lean();

  const used = new Set();
  let highestAssigned = 0;

  for (const record of registrations) {
    const numericMatch = /^(?:REG-)?(\d+)$/i.exec(String(record.registrationNumber || "").trim());
    const numericValue = numericMatch ? Number.parseInt(numericMatch[1], 10) : 0;
    const canonical = numericValue > 0 ? padRegistrationNumber(numericValue) : "";

    if (canonical && !used.has(canonical)) {
      used.add(canonical);
      highestAssigned = Math.max(highestAssigned, numericValue);
      if (String(record.registrationNumber) !== canonical) {
        await Registration.updateOne(
          { _id: record._id },
          { $set: { registrationNumber: canonical } },
        );
      }
    } else {
      let nextNumber = Math.max(highestAssigned + 1, 1);
      while (used.has(padRegistrationNumber(nextNumber))) nextNumber += 1;
      const replacement = padRegistrationNumber(nextNumber);
      used.add(replacement);
      highestAssigned = nextNumber;
      await Registration.updateOne(
        { _id: record._id },
        { $set: { registrationNumber: replacement } },
      );
    }
  }

  await RegistrationCounter.findOneAndUpdate(
    { _id: COUNTER_ID },
    { $max: { sequence: highestAssigned } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}
