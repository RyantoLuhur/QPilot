-- Measured hybrid agent vs rules decision share (Backend PRD Section 9.7)
SELECT mode, count(*) AS decision_count, coalesce(sum(llm_calls), 0) AS total_llm_calls
FROM decisions
GROUP BY mode
ORDER BY decision_count DESC;
