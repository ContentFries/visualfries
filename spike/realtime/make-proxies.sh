# Builds the CF053 live proxies: packed picture|matte (talk), plate (montage), program sound, reference render.
# Usage: bash spike/realtime/make-proxies.sh <cf053-edit/vf dir> <out dir>
set -e; VF=$1; cd $2
ffmpeg -y -v error -i $VF/build/talk-a.mp4 -i $VF/build/talk-a.matte.mp4 -filter_complex "[0:v]scale=960:540:flags=bicubic,format=yuv420p[p];[1:v]scale=960:540:flags=bicubic,format=yuv420p[m];[p][m]hstack=inputs=2[v]" -map "[v]" -an -c:v libx264 -preset medium -crf 20 -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart talk.packed.mp4
ffmpeg -y -v error -i $VF/build/montaz-v5.mp4 -vf scale=960:540:flags=bicubic,format=yuv420p -an -c:v libx264 -preset medium -crf 20 -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart mont.plate.mp4
ffmpeg -y -v error -i $VF/out/cf053-part1-v4.mp4 -vn -c:a aac -b:a 160k -movflags +faststart program.m4a
ffmpeg -y -v error -i $VF/out/cf053-part1-v4.mp4 -vf scale=960:540 -c:v libx264 -crf 22 -g 12 -c:a aac -b:a 128k -movflags +faststart part1-render.mp4
