import Registration from "../models/Registration.js";
import RegistrationCounter from "../models/RegistrationCounter.js";

const COUNTER_ID = "registrationNumber";

export function padRegistrationNumber(number) {
  const numericValue = Number.parseInt(String(number), 10);
  if (!Number.isInteger(numericValue) || numericValue < 1) return "01";
  return String(numericValue).padStart(2, "0");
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
  const assigned = await Registration.find({
    registrationNumber: { $exists: true, $ne: null },
  })
    .select("registrationNumber")
    .lean();

  let highestAssigned = 0;
  for (const record of assigned) {
    const numericValue = Number.parseInt(String(record.registrationNumber), 10);
    if (!Number.isInteger(numericValue) || numericValue < 1) continue;
    highestAssigned = Math.max(highestAssigned, numericValue);

    const paddedValue = padRegistrationNumber(numericValue);
    if (String(record.registrationNumber) !== paddedValue) {
      await Registration.updateOne(
        { _id: record._id, registrationNumber: record.registrationNumber },
        { $set: { registrationNumber: paddedValue } },
      );
    }
  }

  await RegistrationCounter.findOneAndUpdate(
    { _id: COUNTER_ID },
    { $max: { sequence: highestAssigned } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const missing = await Registration.find({
    $or: [
      { registrationNumber: { $exists: false } },
      { registrationNumber: null },
    ],
  })
    .sort({ createdAt: 1, _id: 1 })
    .select("_id")
    .lean();

  for (const record of missing) {
    const counter = await RegistrationCounter.findOneAndUpdate(
      { _id: COUNTER_ID },
      { $inc: { sequence: 1 } },
      { new: true },
    );
    if (!counter) continue;
    await Registration.updateOne(
      {
        _id: record._id,
        $or: [
          { registrationNumber: { $exists: false } },
          { registrationNumber: null },
        ],
      },
      { $set: { registrationNumber: padRegistrationNumber(counter.sequence) } },
    );
  }
}
