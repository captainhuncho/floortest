/** The topic for a sender's question about a track: the form then says what to include. */
export const TRACK_TOPIC = "A track I sent";

/** The topics the form offers; anything else is filed as General. */
export const CONTACT_TOPICS = ["General", "Account or billing", TRACK_TOPIC, "Report abuse", "Impersonation", "Copyright claim", "Suspension appeal", "Locked out of my account", "Privacy request", "Partnerships"] as const;
