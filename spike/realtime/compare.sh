# Side-by-side stills (live | visualfries still | final film) and SSIM/PSNR at 1280x720.
set -e
M=$1; C=$HOME/spike-rt/cmp; OUT=$M/compare; mkdir -p $OUT
FONT=$HOME/spike-rt/cf053/fonts/InterTight.ttf
rows=()
for t in 2 22 30.4 38.5 52; do
  for k in live still final; do
    src=$([ $k = live ] && echo $M/live-$t.png || echo $C/$k-$t.png)
    magick $src -resize 640x360! -font $FONT -pointsize 22 -fill white -undercolor "#0009" -annotate +10+30 " $k  ${t}s " $OUT/$k-$t.png
  done
  ffmpeg -y -v error -i $OUT/live-$t.png -i $OUT/still-$t.png -i $OUT/final-$t.png -filter_complex hstack=inputs=3 $OUT/row-$t.png
  rows+=(-i $OUT/row-$t.png)
  s=$(ffmpeg -v info -i $M/live-$t.png -i $C/still-$t.png -lavfi "[1]scale=1280:720[r];[0][r]ssim" -f null - 2>&1 | grep -o "All:[0-9.]*" )
  p=$(ffmpeg -v info -i $M/live-$t.png -i $C/still-$t.png -lavfi "[1]scale=1280:720[r];[0][r]psnr" -f null - 2>&1 | grep -o "average:[0-9.inf]*" )
  f=$(ffmpeg -v info -i $C/final-$t.png -i $C/still-$t.png -lavfi "ssim" -f null - 2>&1 | grep -o "All:[0-9.]*" )
  echo "$t live-vs-still SSIM $s PSNR $p | final-vs-still SSIM $f"
done
ffmpeg -y -v error "${rows[@]}" -filter_complex vstack=inputs=5 $OUT/side-by-side.jpg
echo compare-done
