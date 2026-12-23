// Linked into the Linux runner by scripts/nsh.mjs. NSH 0.10.1 runs the app's key bindings before the focused field
// sees a key, and an editor binds Backspace, Return and the arrows. An input method that keeps what it composes in
// a window of its own (Fcitx with its preedit off) tells the field nothing, so the editor took those keys from it:
// Backspace deleted the document's text instead of the letters being typed. Here the input method of the focused
// field is asked first, as in any other GTK application, and a binding gets the keys it leaves.
// The arrows, Home, End and the page keys with Alt alone are bound by NSH's editor as well as by the app. While a
// controller's mnemonic modifier is held, which is Alt, GTK takes the bindings of a key in turns, so the app's ran at
// every other press. The window's controller, which runs them all, gets a modifier no key press has instead, and the
// newest binding goes first at every press, as NSH means it to.
// The window is transparent around its rounded corners: see `clear_ground`.
// Before that, a desktop entry that would hide the app's own is taken away: see `clear_entry`.
// Reported as https://github.com/longbridge/nsh/issues/7330 (the input method) and
// https://github.com/longbridge/nsh/issues/7329 (Alt), both fixed in the nightly of 2026-12-23 and in no stable release
// yet, and as https://github.com/longbridge/nsh/issues/7524 (the ground).
// The few functions of GTK it calls are declared by hand, so linking needs no development package.
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
typedef int (*Shortcut)(void *widget, void *args, void *data);
typedef void (*Destroy)(void *data);
typedef struct { Shortcut run; void *data; Destroy destroy; } Held;

extern void *__real_gtk_callback_action_new(Shortcut run, void *data, Destroy destroy);
extern void __real_gtk_widget_add_controller(void *widget, void *controller);
extern int gtk_event_controller_get_propagation_phase(void *controller);
extern void gtk_shortcut_controller_set_mnemonics_modifiers(void *controller, unsigned modifiers);
extern void *g_malloc(size_t size);
extern void g_free(void *memory);
extern void g_object_unref(void *object);
extern int g_type_check_instance_is_a(void *instance, size_t type);
extern unsigned g_list_model_get_n_items(void *list);
extern void *g_list_model_get_item(void *list, unsigned position);
extern void *gtk_widget_get_root(void *widget);
extern void *gtk_root_get_focus(void *root);
extern void *gtk_widget_observe_controllers(void *widget);
extern size_t gtk_shortcut_controller_get_type(void);
extern size_t gtk_event_controller_key_get_type(void);
extern void *gtk_event_controller_get_current_event(void *controller);
extern void *gtk_event_controller_key_get_im_context(void *controller);
extern int gtk_im_context_filter_keypress(void *context, void *event);
extern unsigned gdk_event_get_time(void *event);
extern int gdk_event_get_event_type(void *event);
extern void *gdk_display_get_default(void);
extern void *gtk_css_provider_new(void);
extern void gtk_css_provider_load_from_data(void *provider, const char *data, ptrdiff_t length);
extern void gtk_style_context_add_provider_for_display(void *display, void *provider, unsigned priority);

// What `pick` finds in the first controller of `type` on the widget that has it. Controllers stay with their widget.
static void *of_controllers(void *widget, size_t type, void *(*pick)(void *controller)) {
  void *list = gtk_widget_observe_controllers(widget), *found = NULL;
  unsigned count = g_list_model_get_n_items(list);
  for (unsigned i = 0; i < count && !found; i++) {
    void *controller = g_list_model_get_item(list, i);
    if (g_type_check_instance_is_a(controller, type)) found = pick(controller);
    g_object_unref(controller);
  }
  g_object_unref(list);
  return found;
}

// Several bindings can match one press; the input method is asked about it once.
static void *asked;
static unsigned asked_at;

static int input_method_takes(void *widget) {
  void *root = gtk_widget_get_root(widget), *focus = root ? gtk_root_get_focus(root) : NULL;
  if (!focus) return 0;
  // Only an editable field has one.
  void *context = of_controllers(focus, gtk_event_controller_key_get_type(), gtk_event_controller_key_get_im_context);
  if (!context) return 0;
  size_t shortcuts = gtk_shortcut_controller_get_type();
  void *event = of_controllers(root, shortcuts, gtk_event_controller_get_current_event);
  if (!event) event = of_controllers(widget, shortcuts, gtk_event_controller_get_current_event);
  if (!event || gdk_event_get_event_type(event) != 4 /* GDK_KEY_PRESS */) return 0;
  unsigned time = gdk_event_get_time(event);
  if (event == asked && time == asked_at) return 0;
  asked = event, asked_at = time;
  return gtk_im_context_filter_keypress(context, event);
}

static int run_after_input_method(void *widget, void *args, void *data) {
  Held *held = data;
  return input_method_takes(widget) || held->run(widget, args, held->data);
}

static void let_go(void *data) {
  Held *held = data;
  if (held->destroy) held->destroy(held->data);
  g_free(held);
}

void *__wrap_gtk_callback_action_new(Shortcut run, void *data, Destroy destroy) {
  Held *held = g_malloc(sizeof *held);
  held->run = run, held->data = data, held->destroy = destroy;
  return __real_gtk_callback_action_new(run_after_input_method, held, let_go);
}

// GTK's own controller for a window's mnemonics runs in the bubble phase and stays as it is.
static void *without_turns(void *controller) {
  if (gtk_event_controller_get_propagation_phase(controller) == 1 /* GTK_PHASE_CAPTURE */)
    gtk_shortcut_controller_set_mnemonics_modifiers(controller, 1u << 27 /* GDK_HYPER_MASK */);
  return NULL;
}

// NSH means a transparent window to have no ground of its own, but its sheet with the theme's ground comes later at the
// same priority, and GTK then takes that one however exact the other is. The corners outside the window's rounding were
// filled with it. The same rule one step higher goes first.
static void clear_ground(void) {
  static int done;
  void *display = done ? NULL : gdk_display_get_default();
  if (!display) return;
  done = 1;
  void *provider = gtk_css_provider_new();
  gtk_css_provider_load_from_data(provider, "window.nsh-transparent .nsh-light, window.nsh-transparent .nsh-dark "
    "{ background: none; }", -1);
  gtk_style_context_add_provider_for_display(display, provider, 601 /* GTK_STYLE_PROVIDER_PRIORITY_APPLICATION + 1 */);
  g_object_unref(provider);
}

// NSH adds a controller each time the app's bindings change, so the window is there before a key is pressed in it.
void __wrap_gtk_widget_add_controller(void *widget, void *controller) {
  size_t shortcuts = gtk_shortcut_controller_get_type();
  int bindings = g_type_check_instance_is_a(controller, shortcuts);
  __real_gtk_widget_add_controller(widget, controller);
  clear_ground();
  void *root = bindings ? gtk_widget_get_root(widget) : NULL;
  if (root) of_controllers(root, shortcuts, without_turns);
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
__attribute__((used, retain)) const char typedown_ime[] = "typedown: the input method sees a key first";
