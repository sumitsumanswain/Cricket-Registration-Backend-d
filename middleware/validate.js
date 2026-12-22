const phonePattern = /^[+\d][\d\s()-]{6,19}$/;

export function validateRegistration(req, res, next) {
  const {
    fullName,
    mobileNumber,
    dateOfBirth,
    village,
    playingRole,
    jerseySize,
    battingStyle,
    bowlingStyle,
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
      .json({ error: "Please enter a valid mobile number." });
  const parsedDate = new Date(`${dateOfBirth}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate > new Date()
  )
    return res
      .status(400)
      .json({ error: "Please enter a valid date of birth." });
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
  req.body = Object.fromEntries(
    Object.entries(req.body).map(([key, value]) => [
      key,
      typeof value === "string" ? value.trim() : value,
    ]),
  );
  next();
}
