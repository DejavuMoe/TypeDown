#!/bin/sh
# Puts GTK 4 into the folder of the AppImage, for the systems that have none or one older than TypeDown needs. It is the
# one of the Debian or Ubuntu that packages, with all it is linked to, in three parts, because AppRun takes no more of
# them than a system lacks:
#   usr/lib/gtk    GTK and what is only there for it
#   usr/lib/base   what the system's graphics drivers and settings go with as well, each in a folder of its own: the
#                  system's is taken where there is one that will do
#   usr/lib/glibc  the C library and its loader, for a system whose own is older than the one the rest was built with
set -e
root=$1
lib=$root/usr/lib
from=$(dirname "$(ldconfig -p | sed -n 's/.*libgtk-4\.so\.1 .*x86-64.* => //p' | head -n 1)")
modules=gtk-4.0/4.0.0/immodules
mkdir -p "$lib/gtk" "$lib/base" "$lib/glibc" "$lib/$modules" "$lib/gio/modules" "$root/usr/share/gtk-4.0"

# Fcitx 5 and IBus each have a module of their own for GTK 4, which has to match it.
for name in fcitx5 ibus; do
  [ -f "$from/$modules/libim-$name.so" ] || { echo "Install fcitx5-frontend-gtk4 and ibus-gtk4 to package the AppImage" >&2; exit 1; }
  cp "$from/$modules/libim-$name.so" "$lib/$modules/"
done

base='libstdc++.so.6 libgcc_s.so.1 libz.so.1 libzstd.so.1 libexpat.so.1 liblzma.so.5 libffi.so.8 libX11.so.6 libXext.so.6
 libXfixes.so.3 libXau.so.6 libXdmcp.so.6 libxcb.so.1 libxcb-shm.so.0 libxcb-render.so.0 libbsd.so.0 libmd.so.0
 libwayland-client.so.0 libwayland-egl.so.1 libfontconfig.so.1 libfreetype.so.6 libpng16.so.16 libbz2.so.1.0
 libbrotlidec.so.1 libbrotlicommon.so.1'
ldd "$lib"/*/TypeDown "$lib/$modules"/*.so | awk '$2 == "=>" { print $1, $3 }' | sort -u | while read -r name file; do
  case "$name" in libc.so.6 | libm.so.6) continue ;; esac
  part=gtk
  case " $(echo $base) " in *" $name "*) part=base/$name && mkdir "$lib/$part" ;; esac
  cp -L "$file" "$lib/$part/$name"
  echo "$file"
done > "$root/files"
for name in ld-linux-x86-64.so.2 libc.so.6 libm.so.6 libmvec.so.1 libdl.so.2 libpthread.so.0 librt.so.1 libresolv.so.2 \
  libutil.so.1 libnss_files.so.2 libnss_dns.so.2 libnss_compat.so.2; do cp -L "$from/$name" "$lib/glibc/$name"; done
chmod 644 "$lib"/gtk/* "$lib"/base/*/* "$lib"/glibc/* "$lib/$modules"/*
chmod 755 "$lib/glibc/ld-linux-x86-64.so.2"

# What GLib starts another program through, which it looks for where the system that packages has it. The variable that
# names this one ends here: the program started looks for its own.
cat > "$lib/gio/launch" <<'END'
#!/bin/sh
unset GIO_LAUNCH_DESKTOP
export GIO_LAUNCHED_DESKTOP_FILE_PID=$$
exec "$@"
END
chmod 755 "$lib/gio/launch"

# The settings of GTK's own dialogs, without which it ends the app that opens one.
cp /usr/share/glib-2.0/schemas/org.gtk.gtk4.*.xml "$root/usr/share/gtk-4.0/"
glib-compile-schemas --strict "$root/usr/share/gtk-4.0"
rm "$root/usr/share/gtk-4.0"/*.xml

# The licence of each package a file is from.
{ cat "$root/files"; echo "$from/libc.so.6"; ls "$from/$modules"/*.so; } | while read -r file; do
  dpkg -S "$(readlink -f "$file")" 2>/dev/null || dpkg -S "$file"
done | sed 's/:.*//' | sort -u | while read -r package; do
  mkdir -p "$root/usr/share/doc/$package"
  cp -L "/usr/share/doc/$package/copyright" "$root/usr/share/doc/$package/"
done
rm "$root/files"
echo "GTK $(basename "$(readlink -f "$from/libgtk-4.so.1")" | sed 's/.*so\.1\.//') with $(ls "$lib"/gtk/* "$lib"/base/*/* | wc -l) libraries"
