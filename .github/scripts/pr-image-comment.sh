#!/usr/bin/env bash
# Writes the PR's build comment (rebase tag and disk image) from the current state
# of PR run $RUN_ID. Safe to run any number of times.
set -euo pipefail

: "${GH_TOKEN:?}" "${GITHUB_REPOSITORY:?}" "${RUN_ID:?}"
PUBLISHER="${PUBLISHER:-armada-os/armada-pr}"
DEST="${DEST:-ghcr.io/armada-os/armada-pr}"
SERVER="${GITHUB_SERVER_URL:-https://github.com}"
MARKER="<!-- armada-disk-image -->"
BOT="github-actions[bot]"

[[ "${RUN_ID}" =~ ^[0-9]+$ ]] || { echo "bad run id" >&2; exit 1; }

run=$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${RUN_ID}")
head_sha=$(jq -r .head_sha <<<"${run}")
status=$(jq -r .status <<<"${run}")
conclusion=$(jq -r '.conclusion // ""' <<<"${run}")
started=$(jq -r .run_started_at <<<"${run}")
# A re-run lists the earlier attempts' artifacts too.
artifacts=$(gh api --paginate "repos/${GITHUB_REPOSITORY}/actions/runs/${RUN_ID}/artifacts?per_page=100" |
  jq -s --arg s "${started}" '[.[].artifacts[] | select(.expired | not) | select(.created_at >= $s)]')

# workflow_run.pull_requests is empty for fork PRs, so the number comes from the
# artifact names. They are PR-controlled, so the PR's head must match this run.
pr=$(jq -r '[.[].name | capture("^armada-(container|disk)-pr(?<n>[1-9][0-9]*)(\\.tar)?$")? | .n] | unique |
  if length == 1 then .[0] else "" end' <<<"${artifacts}")
if [ -z "${pr}" ]; then
  echo "No single PR number in run ${RUN_ID}'s artifacts, nothing to post."
  exit 0
fi
head=$(gh api "repos/${GITHUB_REPOSITORY}/pulls/${pr}" --jq '.head.sha' 2>/dev/null || true)
if [ "${head}" != "${head_sha}" ]; then
  echo "PR #${pr} is at ${head:-unknown}, run ${RUN_ID} built ${head_sha}. Not posting."
  exit 0
fi

# A publish run also succeeds when it skips a superseded build.
published=false
pub_run=$(gh api "repos/${PUBLISHER}/actions/runs?event=repository_dispatch&per_page=100" |
  jq -r --arg t "publish ${RUN_ID}" --arg s "${started}" \
    '[.workflow_runs[] | select(.display_title == $t and .created_at >= $s)] | sort_by(.created_at) | last | .id // ""')
if [ -n "${pub_run}" ] && gh api "repos/${PUBLISHER}/actions/runs/${pub_run}/jobs" |
  jq -e '.jobs[] | select(.name == "Published" and .conclusion == "success")' >/dev/null; then
  published=true
fi

disk=$(jq -r --arg n "armada-disk-pr${pr}" '[.[] | select(.name == $n)] | first | .id // ""' <<<"${artifacts}")

commit="[\`${head_sha:0:7}\`](${SERVER}/${GITHUB_REPOSITORY}/commit/${head_sha})"
run_link="${SERVER}/${GITHUB_REPOSITORY}/actions/runs/${RUN_ID}"

body="${MARKER}"
if [ "${published}" = true ]; then
  body+="
<!-- published:${head_sha} -->
### Test on a device

\`\`\`
armada-rebase pr-${pr}
\`\`\`

Unsigned, unreviewed build of ${commit}. Later pushes arrive as Steam updates.
Deleted 7 days after the PR closes.
"
fi
body+="
### Disk image

"
if [ -n "${disk}" ]; then
  body+="[\`armada-disk-pr${pr}\`](${run_link}/artifacts/${disk})"
elif [ "${status}" != completed ]; then
  body+="[Building…](${run_link})"
elif [ "${published}" = true ]; then
  body+="Not built: the [run](${run_link}) ended in \`${conclusion:-failure}\`."
else
  echo "Run ${RUN_ID} has neither a published tag nor a disk image, nothing to post."
  exit 0
fi

existing=$(gh api --paginate "repos/${GITHUB_REPOSITORY}/issues/${pr}/comments?per_page=100" |
  jq -s -c --arg m "${MARKER}" --arg b "${BOT}" \
    '[.[][] | select(.user.login == $b and (.body | startswith($m)))] | sort_by(.created_at) | map({id, body})')
latest=$(jq -r 'last | .id // ""' <<<"${existing}")
payload=$(jq -n --arg b "${body}" '{body: $b}')

# Edits do not notify, so a commit not yet announced gets a fresh comment.
repost=false
if [ "${published}" = true ] && ! jq -e --arg s "<!-- published:${head_sha} -->" \
    'last | .body // "" | contains($s)' <<<"${existing}" >/dev/null; then
  repost=true
fi

if [ "${repost}" = false ] && [ -n "${latest}" ]; then
  gh api -X PATCH "repos/${GITHUB_REPOSITORY}/issues/comments/${latest}" --input - <<<"${payload}" >/dev/null
  keep="${latest}"
  echo "Updated comment ${latest} on PR #${pr}."
else
  keep=$(gh api -X POST "repos/${GITHUB_REPOSITORY}/issues/${pr}/comments" --input - <<<"${payload}" --jq .id)
  echo "Posted comment ${keep} on PR #${pr}."
fi
for id in $(jq -r '.[].id' <<<"${existing}"); do
  [ "${id}" = "${keep}" ] && continue
  gh api -X DELETE "repos/${GITHUB_REPOSITORY}/issues/comments/${id}" >/dev/null || true
done
