// Linked into the Linux runner by scripts/nsh.mjs, for three things: a desktop entry that would hide TypeDown's own is
// taken away at the start (`clear_entry`), the window is transparent around its rounded corners (`clear_ground`), and
// a GTK theme in a person's own folder does not paint over the fields (`__wrap_gtk_style_context_add_provider`).
// The second is https://github.com/longbridge/nsh/issues/7524, fixed after NSH 0.11.0 and in no stable release yet.
// The few functions of GTK it calls are declared by hand, so linking needs no development package.
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

extern void __real_gtk_widget_add_controller(void *widget, void *controller);
extern void __real_gtk_style_context_add_provider(void *context, void *provider, unsigned priority);
extern void g_object_unref(void *object);
extern void *gdk_display_get_default(void);
extern void *gtk_css_provider_new(void);
extern void gtk_css_provider_load_from_data(void *provider, const char *data, ptrdiff_t length);
extern void gtk_style_context_add_provider_for_display(void *display, void *provider, unsigned priority);

// ~/.config/gtk-4.0/gtk.css, where many themes are installed, goes before every sheet of an app, at 800.
enum { ABOVE_USER = 200 };

// NSH means a transparent window to have no ground of its own, but its sheet with the theme's ground comes later at the
// same priority, and GTK then takes that one however exact the other is. The corners outside the window's rounding were
// filled with it. The same rule above both, and above a person's own theme, goes first.
static void clear_ground(void) {
  static int done;
  void *display = done ? NULL : gdk_display_get_default();
  if (!display) return;
  done = 1;
  void *provider = gtk_css_provider_new();
  gtk_css_provider_load_from_data(provider, "window.nsh-transparent, window.nsh-transparent .nsh-light, "
    "window.nsh-transparent .nsh-dark { background: none; }", -1);
  gtk_style_context_add_provider_for_display(display, provider, 601 + ABOVE_USER);
  g_object_unref(provider);
}

// NSH gives the views of a window their controllers before it shows them, so this is early enough.
void __wrap_gtk_widget_add_controller(void *widget, void *controller) {
  __real_gtk_widget_add_controller(widget, controller);
  clear_ground();
}

// NSH gives each field a sheet of its own, which takes GTK's ground and frame away and sets the font and the inks. A
// theme's white ground for text views went over it: the field that takes the keys of the page, one point wide and
// unseen, was a white line over the lower half of the caret, and a formula or front matter was written on white
// (https://github.com/longbridge/nsh/issues/7662). Only the sheets of one field come this way.
void __wrap_gtk_style_context_add_provider(void *context, void *provider, unsigned priority) {
  __real_gtk_style_context_add_provider(context, provider, priority + ABOVE_USER);
}

// The entry in a person's own folder goes before the one a package installs, and NSH leaves it alone when it starts
// another program. Two of those have no use to an installed TypeDown, and hide its name and icon from the dock: the
// one `nsh run` writes to run the source, which has no icon and is not to be shown, and the one an AppImage wrote
// (scripts/AppRun) that is not there any more. NSH writes the right one a moment later. Any other entry stays.
__attribute__((constructor)) static void clear_entry(void) {
  char path[4096], text[8192], program[4096];
  const char *data = getenv("XDG_DATA_HOME"), *home = getenv("HOME"), *of = data && *data ? data : home;
  if (!of || snprintf(path, sizeof path, "%s%s/applications/com.packr2.typedown.desktop", of,
    of == data ? "" : "/.local/share") >= (int) sizeof path) return;
  FILE *file = fopen(path, "r");
  if (!file) return;
  size_t length = fread(text, 1, sizeof text - 1, file);
  fclose(file);
  text[length] = 0;
  int stale = strstr(text, "\nX-NSH-Development=true") != NULL;
  const char *try = strstr(text, "\nX-TypeDown-AppImage=true") ? strstr(text, "\nTryExec=") : NULL;
  if (try) {
    size_t size = strcspn(try += 9, "\n");
    // A path with a backslash is written escaped: such an entry stays.
    if (size < sizeof program && !memchr(try, '\\', size)) {
      memcpy(program, try, size);
      program[size] = 0;
      stale |= access(program, F_OK) != 0;
    }
  }
  if (stale) unlink(path);
}

// scripts/nsh.mjs looks for this in the finished runner.
__attribute__((used, retain)) const char typedown_start[] = "typedown: linked with linux-start.c";
