const phonePattern = /^\d{10}$/;

export function validateRegistration(req, res, next) {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    return res.status(400).json({ error: "Registration data must be a JSON object." });

  req.body = Object.fromEntries(
    Object.entries(req.body).map(([key, value]) => [
      key,
      typeof value === "string" ? value.trim() : value,
    ]),
  );

  const {
    fullName,
    mobileNumber,
    dateOfBirth,
    village,
    playingRole,
    jerseySize,
    battingStyle,
    bowlingStyle,
    termsAccepted,
  } = req.body;
  const missing = [
    "fullName",
    "mobileNumber",
    "dateOfBirth",
    "village",
    "playingRole",
    "jerseySize",
  ].filter((key) => !String(req.body[key] || "").trim());
  if (missing.length)
    return res
      .status(400)
      .json({ error: `Missing required fields: ${missing.join(", ")}.` });
  if (!phonePattern.test(mobileNumber))
    return res
      .status(400)
      .json({ error: "Mobile number must be exactly 10 digits." });
  const dateParts = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(dateOfBirth);
  const parsedDate = dateParts
    ? new Date(Date.UTC(Number(dateParts[1]), Number(dateParts[2]) - 1, Number(dateParts[3])))
    : null;
  const validCalendarDate = Boolean(
    parsedDate &&
      parsedDate.getUTCFullYear() === Number(dateParts[1]) &&
      parsedDate.getUTCMonth() === Number(dateParts[2]) - 1 &&
      parsedDate.getUTCDate() === Number(dateParts[3]),
  );
  if (!validCalendarDate || parsedDate > new Date())
    return res
      .status(400)
      .json({ error: "Please enter a valid date of birth." });
  const today = new Date();
  let age = today.getFullYear() - parsedDate.getUTCFullYear();
  const birthdayHasNotOccurred =
    today.getMonth() < parsedDate.getUTCMonth() ||
    (today.getMonth() === parsedDate.getUTCMonth() &&
      today.getDate() < parsedDate.getUTCDate());
  if (birthdayHasNotOccurred) age -= 1;
  if (age < 15)
    return res
      .status(400)
      .json({ error: "Invalid! Minimum age must be 15 years." });
  if (termsAccepted !== true && termsAccepted !== "true")
    return res
      .status(400)
      .json({ error: "Please accept the Terms & Conditions before submitting your registration." });
  if (!["batting", "bowling", "all-rounder"].includes(playingRole))
    return res
      .status(400)
      .json({ error: "Please select a valid playing role." });
  if (!["s", "m", "l", "xl", "xxl"].includes(jerseySize))
    return res
      .status(400)
      .json({ error: "Please select a valid jersey size." });
  if (
    (playingRole === "batting" && !battingStyle) ||
    (playingRole === "bowling" && !bowlingStyle) ||
    (playingRole === "all-rounder" && (!battingStyle || !bowlingStyle))
  )
    return res
      .status(400)
      .json({
        error: "Please provide the selected batting and bowling styles.",
      });
  if (
    req.body.passportPhoto !== undefined &&
    req.body.passportPhoto !== null &&
    (typeof req.body.passportPhoto !== "object" ||
      typeof req.body.passportPhoto.dataUrl !== "string")
  )
    return res.status(400).json({ error: "Please provide a valid passport photo." });
  const passportPhoto = req.body.passportPhoto;
  const dataUrl = passportPhoto?.dataUrl;
  const encodedPhoto = typeof dataUrl === "string" ? dataUrl.split(",")[1] || "" : "";
  const decodedPhotoSize = encodedPhoto
    ? Math.floor((encodedPhoto.length * 3) / 4) -
      ((encodedPhoto.endsWith("==") && 2) || (encodedPhoto.endsWith("=") && 1) || 0)
    : 0;
  if (
    (passportPhoto?.size &&
      Number(passportPhoto.size) > 1.5 * 1024 * 1024) ||
    decodedPhotoSize > 1.5 * 1024 * 1024
  )
    return res.status(400).json({ error: "Photo must be 1.5 MB or smaller." });
  next();
}
