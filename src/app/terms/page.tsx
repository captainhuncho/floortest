import { LegalPage } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";
import { SHARED_RESPONSIBILITY, SHARING_LEGAL, sharingTermsWording } from "@/lib/legal-sharing";

export const metadata = { title: "Terms of Use — FloorTest", description: "Read FloorTest’s Terms of Use for sending and receiving unreleased music, account rules, rights, acceptable use and copyright complaints.", alternates: { canonical: "/terms" } };

export default async function Terms() {
  // Private sharing and team review: the new wording replaces the 1 Oct colleague wording while the "sharing" switch is
  // on. Earlier acceptances still count until the owner turns on "terms_reaccept" (12 Dec 2026); see sharingTermsWording.
  const sharing = await sharingTermsWording();
  const S = SHARING_LEGAL.terms;
  return (
    <LegalPage
      title="Terms of Use"
      updated={sharing ? SHARING_LEGAL.updated : LEGAL.updated}
      sections={[
        [
          "Who we are",
          [`FloorTest is operated by ${LEGAL.operator} (“we”). Contact: ${LEGAL.email}.`],
        ],
        [
          "The service",
          [
            "FloorTest lets receivers collect unreleased music through a receiving link, and lets senders deliver original audio files to them. It's currently a private beta and may change or be unavailable.",
            "Everyone who uses FloorTest is a user. Users are one of two kinds: receivers, who have an account and a link that collects music (DJs, curators, labels), and senders, who send music to a receiver's link. These terms apply to all users. You must be 18 or over to use FloorTest.",
          ],
        ],
        [
          "If you send music",
          [
            "Only send music you own or are authorised to share. You keep all rights to your music.",
            "When you send a track you must say truthfully whether you used AI to make it: not at all, partly (for example AI vocals, stems or mastering), or fully. The receiver sees your answer. Don't send AI-generated vocals or music made to sound like a real artist unless you have their permission. A false answer breaks these Terms, and we may remove the track and block or suspend the sender.",
            "By sending a track you give the receiver you chose permission to listen to it, download it and evaluate it. They may also play it in their DJ sets, live performances and broadcasts, but only if you allow that when you send it (the box on the send form). Otherwise it's for evaluation only.",
            ...(sharing ? [S.senderSharing, S.senderTeam] : []),
            "The receiver may not release, distribute, sell, license or upload your track as a release on any platform without a separate written agreement with you.",
          ],
        ],
        [
          "If you receive music",
          [
            "Use tracks you receive only as described above. Don't release, distribute, sell or publish them without a written agreement with the sender.",
            ...(sharing ? [S.receiver] : []),
            "You're responsible for how you use contact details senders share with you.",
            "Every file is checked for viruses and confirmed to be real audio before it reaches you. No check catches everything, so keep your security software up to date.",
          ],
        ],
        ...(sharing ? ([["If someone shares a collection with you", S.recipients]] as [string, string[]][]) : []),
        ["Shared desks and collections", SHARED_RESPONSIBILITY],
        [
          "Acceptable use",
          [
            "No malware, spam, harassment, impersonation or content that infringes someone else's rights. We may remove content, block senders or suspend accounts that break these rules.",
          ],
        ],
        [
          "Copyright complaints",
          [
            `If you believe music on FloorTest was sent without the rights holder's permission, email ${LEGAL.copyright} with the track, the receiver's link and why you hold the rights. We'll review it promptly and remove it where appropriate.`,
          ],
        ],
        [
          "Beta invites and bonuses",
          [
            "Sign-up is by invitation during the beta. Personal invites work once, for the email address they were sent to. Don't sell or publish invite codes.",
            "Referral bonuses such as extra track slots are part of the beta and may be changed or withdrawn later.",
            "The Verified mark means we checked that the account controlled the linked profile when it was verified. It isn't an endorsement or a guarantee of identity, and we can remove it at any time.",
          ],
        ],
        [
          "Your account",
          [
            "Keep your password safe and turn on two-factor sign-in if you can. You're responsible for activity on your account.",
            "We may suspend an account that breaks these terms or puts other users at risk; suspension takes your link offline but doesn't delete your data. You can close your account at any time from Settings, which deletes your data as described in the Privacy Policy.",
          ],
        ],
        [
          "Plans and pricing",
          [
            "Plans limit how many active tracks you can hold. Paid billing isn't enabled during the beta. We'll give at least 30 days' notice before charging anything, and you can leave without paying.",
            "Free use of Pro or Team during the beta is a temporary trial, not a gift, a purchase or a lifetime plan. It has no cash value, can't be sold, transferred or exchanged, and ends when paid plans start. The same applies to referral bonuses and extra track slots.",
          ],
        ],
        [
          "Liability",
          [
            "The beta is provided as is, and we can't promise it will always be available or free of errors. Keep your own copies of anything important.",
            "Nothing in these terms limits liability that can't be limited by law, including for death or personal injury caused by negligence, or for fraud. Otherwise, we aren't liable for indirect or unforeseeable loss, and while the service is free our total liability to you is limited to £100.",
          ],
        ],
        [
          "Changes and law",
          [
            "We may change these Terms and the Privacy Policy at any time. If a change is material, we will tell you by updating the date and posting it on FloorTest, or by other appropriate means, such as email. Using FloorTest after a change takes effect means you accept it.",
            "These terms are governed by the laws of Ghana. If you're a consumer, you keep any protections the law of the country you live in gives you, and can bring claims in your local courts.",
          ],
        ],
      ]}
    />
  );
}
