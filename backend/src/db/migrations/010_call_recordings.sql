-- Call recordings are listed per case, so every voice call needs its case. Partner offer calls were logged without
-- one: link those whose partner accepted a case while that call was running (only when exactly one case fits).
CREATE INDEX IF NOT EXISTS interactions_voice_idx ON interactions(started_at DESC) WHERE channel = 'voice';

UPDATE interactions i SET case_id = m.case_id
  FROM (
    SELECT i2.id, min(a.case_id) AS case_id
      FROM interactions i2
      JOIN vendors v ON right(regexp_replace(v.mobile, '\D', '', 'g'), 10) = i2.phone
      JOIN assignments a ON a.vendor_id = v.id AND a.accepted_at BETWEEN i2.started_at AND i2.ended_at
     WHERE i2.channel = 'voice' AND i2.case_id IS NULL AND i2.intent = 'vendor_offer'
     GROUP BY i2.id HAVING count(DISTINCT a.case_id) = 1
  ) m
 WHERE m.id = i.id;
