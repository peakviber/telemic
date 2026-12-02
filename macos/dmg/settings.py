# dmgbuild settings for the Telemic installer window. make-dmg.sh runs:
#   dmgbuild -s dmg/settings.py -D app=<Telemic.app> -D background=<dir>/background.png <volname> <out.dmg>
# dmgbuild writes the window layout (.DS_Store) itself, so this works headless, in CI, with no
# Finder scripting. It also finds background@2x.png next to background.png and joins them into
# a HiDPI TIFF.
#
# Layout (points, origin top-left) must match dmg/background.swift.
import os.path

app = defines["app"]  # noqa: F821  (dmgbuild provides `defines`)
app_name = os.path.basename(app)

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
icon = os.path.join(app, "Contents", "Resources", "AppIcon.icns")  # volume icon

background = defines["background"]  # noqa: F821
# Window frame: 640×400 of content plus Finder's title bar (32 pt on macOS 26, less before;
# the background is drawn taller, so a shorter title bar just shows more gradient).
window_rect = ((200, 120), (640, 432))
default_view = "icon-view"
show_toolbar = False
show_sidebar = False
show_status_bar = False
show_tab_view = False
show_pathbar = False
show_icon_preview = False
include_icon_view_settings = True
include_list_view_settings = False

arrange_by = None
icon_size = 128
text_size = 13
label_pos = "bottom"
icon_locations = {
    app_name: (170, 205),
    "Applications": (470, 205),
}
hide_extensions = [app_name]
