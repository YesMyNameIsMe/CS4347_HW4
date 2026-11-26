// One shared definition of "active digital access", used by the catalog (availability display)
// AND by the borrow endpoint (license limit), so the two can never disagree.
// End_date is the date access expires: usable on days before End_date, and NULL = no expiry.
// Alias `da` must be DIGITAL_ACCESS in the query that embeds this.
export const ACTIVE_ACCESS =
  "(da.Start_date <= CURDATE() AND (da.End_date IS NULL OR da.End_date > CURDATE()))";
