// Where an audit stands: posts collected, analyzed and scored per brand, money spent, the latest log lines.
import { db, spendTotals, SC_USD_PER_CREDIT, config } from "./lib.ts";
export async function status() {
  console.table(db().prepare(`SELECT p.brand, p.platform, COUNT(*) posts, SUM(m.status='done') analyzed, SUM(m.status='error') media_err,
    SUM(s.answers_json IS NOT NULL) scored FROM posts p LEFT JOIN media m ON m.post_id=p.id LEFT JOIN scores s ON s.post_id=p.id GROUP BY 1,2`).all());
  console.table(db().prepare("SELECT provider, ROUND(SUM(units),1) units, MAX(unit) unit, ROUND(SUM(usd),4) usd FROM spend GROUP BY provider").all());
  const t = spendTotals();
  console.log(`Spent so far: about $${(t.usd + t.credits * SC_USD_PER_CREDIT).toFixed(2)} (${t.credits} ScrapeCreators credits). Cap: $${config.budget.usd_cap}, ${config.budget.scrapecreators_credit_cap} credits.`);
  console.table(db().prepare("SELECT at, step, level, msg FROM log WHERE step NOT IN ('collect-done','swap') ORDER BY id DESC LIMIT 8").all());
}
