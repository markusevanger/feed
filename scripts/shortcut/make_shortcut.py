"""Generate the "Post to feed" iOS share-sheet shortcut as an unsigned plist.

Usage: python3 make_shortcut.py <out.shortcut>   (then: shortcuts sign -i <out> -o "Trip post.shortcut")
"""
import json
import pathlib
import plistlib
import sys
import uuid

OBJ = "\ufffc"  # object replacement char marking where a variable sits inside text

out = sys.argv[1]
UPLOAD_URL = "https://cdn.markusevanger.no/upload"
SPEED_URL = "https://cdn.markusevanger.no/speed"
SHARE_URL = "https://cdn.markusevanger.no/share"  # passed on to the site, so posting works where Vercel does not
NAME = "Trip post"


def uid():
    return str(uuid.uuid4()).upper()


def out_ref(output_uuid, name):
    return {"Type": "ActionOutput", "OutputUUID": output_uuid, "OutputName": name}


def var_ref(name):
    return {"Type": "Variable", "VariableName": name}


def attach(value):
    return {"Value": value, "WFSerializationType": "WFTextTokenAttachment"}


def text(*parts):
    """Text with inline variables: parts are str or reference dicts."""
    s, attachments = "", {}
    for p in parts:
        if isinstance(p, str):
            s += p
        else:
            attachments[f"{{{len(s.encode('utf-16-le')) // 2}, 1}}"] = p
            s += OBJ
    return {"Value": {"string": s, "attachmentsByRange": attachments}, "WFSerializationType": "WFTextTokenString"}


def dictionary(items):
    return {"Value": {"WFDictionaryFieldValueItems": items}, "WFSerializationType": "WFDictionaryFieldValue"}


def action(ident, **params):
    return {"WFWorkflowActionIdentifier": f"is.workflow.actions.{ident}", "WFWorkflowActionParameters": params}


auth_header = dictionary([
    {"WFItemType": 0, "WFKey": text("Authorization"), "WFValue": text("Bearer ", var_ref("APIKey"))}
])

u_key, u_title, u_imgs, u_conv, u_upload, u_combined, u_body, u_enc, u_share, u_msg = (uid() for _ in range(10))
loop, branch, menu, done = uid(), uid(), uid(), uid()
u_newest, u_created, u_date, u_iso = uid(), uid(), uid(), uid()
u_cities, u_city, u_cityval, u_cityenc = uid(), uid(), uid(), uid()
u_speed, u_result, double, tested, u_keyclean = uid(), uid(), uid(), uid(), uid()
u_video, u_video720, u_exts, isvideo, anyvideo, sizes, small, uploads = (uid() for _ in range(8))

# The cities, in order. From the private plan: this repo is public
AUTO = "Automatic"
plan = json.loads((pathlib.Path(__file__).parents[2] / ".private/trip.json").read_text())
cities = list(dict.fromkeys(stop["name"] for stop in plan["stops"]))


def set_text(var, value):
    u = uid()
    return [action("gettext", UUID=u, WFTextActionText=value),
            action("setvariable", WFVariableName=var, WFInput=attach(out_ref(u, "Text")))]


actions = [
    # The MEDIA_API_KEY: asked for on import (WFWorkflowImportQuestions)
    action("gettext", UUID=u_key, WFTextActionText=""),
    # A line break pasted along with it makes iOS drop the whole Authorization header
    action("text.replace", UUID=u_keyclean, WFInput=text(out_ref(u_key, "Text")),
           WFReplaceTextFind=r"\s", WFReplaceTextReplace="", WFReplaceTextRegularExpression=True),
    action("setvariable", WFVariableName="APIKey", WFInput=attach(out_ref(u_keyclean, "Updated Text"))),
    # Test the connection with 1 MB (1 kB doubled ten times) before anything is typed or uploaded, and show the result.
    # The server answers within about 8 sec, however slow it is. No connection at all: iOS stops the shortcut itself
    *set_text("Sample", "x" * 1024),
    action("repeat.count", GroupingIdentifier=double, WFControlFlowMode=0, WFRepeatCount=10),
    *set_text("Sample", text(var_ref("Sample"), var_ref("Sample"))),
    action("repeat.count", GroupingIdentifier=double, WFControlFlowMode=2, UUID=uid()),
    action("downloadurl", UUID=u_speed, WFURL=SPEED_URL, WFHTTPMethod="POST", Advanced=True, ShowHeaders=True,
           WFHTTPHeaders=auth_header, WFHTTPBodyType="File", WFRequestVariable=attach(var_ref("Sample"))),
    action("getvalueforkey", UUID=u_result, WFInput=attach(out_ref(u_speed, "Contents of URL")),
           WFDictionaryKey="message", WFGetDictionaryValueType="Value"),
    action("conditional", GroupingIdentifier=tested, WFControlFlowMode=0, WFCondition=100,
           WFInput={"Type": "Variable", "Variable": attach(out_ref(u_result, "Dictionary Value"))}),
    action("alert", WFAlertActionTitle="Connection test",
           WFAlertActionMessage=text(out_ref(u_result, "Dictionary Value")), WFAlertActionCancelButtonShown=True),
    action("conditional", GroupingIdentifier=tested, WFControlFlowMode=1),
    action("alert", WFAlertActionTitle="Test failed",
           WFAlertActionMessage=text(out_ref(u_speed, "Contents of URL")), WFAlertActionCancelButtonShown=False),
    action("exit"),
    action("conditional", GroupingIdentifier=tested, WFControlFlowMode=2, UUID=uid()),
    action("ask", UUID=u_title, WFAskActionPrompt="Post title", WFInputType="Text", WFAllowsMultilineText=False),
    action("setvariable", WFVariableName="Title", WFInput=attach(out_ref(u_title, "Provided Input"))),
    # Which email on /live it goes in. Automatic: by the date
    action("list", UUID=u_cities, WFItems=[AUTO, *cities]),
    action("choosefromlist", UUID=u_city, WFInput=attach(out_ref(u_cities, "List")), WFChooseFromListActionPrompt="City"),
    action("text.replace", UUID=u_cityval, WFInput=text(out_ref(u_city, "Chosen Item")),
           WFReplaceTextFind=AUTO, WFReplaceTextReplace=""),
    action("urlencode", UUID=u_cityenc, WFInput=text(out_ref(u_cityval, "Updated Text")), WFEncodeMode="Encode"),
    # Post date, prefilled with the newest shared item's date; it orders the feed (server: ?date=)
    action("filter.files", UUID=u_newest, WFContentItemInputParameter=attach({"Type": "ExtensionInput"}),
           WFContentItemSortProperty="Creation Date", WFContentItemSortOrder="Latest First",
           WFContentItemLimitEnabled=True, WFContentItemLimitNumber=1.0),
    action("properties.files", UUID=u_created, WFInput=attach(out_ref(u_newest, "Files")),
           WFContentItemPropertyName="Creation Date"),
    action("ask", UUID=u_date, WFAskActionPrompt="Post date", WFInputType="Date",
           WFAskActionDefaultAnswerDate=text(out_ref(u_created, "Creation Date"))),
    action("format.date", UUID=u_iso, WFDate=text(out_ref(u_date, "Provided Input")),
           WFDateFormatStyle="ISO 8601", WFISO8601IncludeTime=False),
    action("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=0, WFMenuPrompt="Publish now?",
           WFMenuItems=["Publish now", "Save as draft"]),
    action("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=1, WFMenuItemTitle="Publish now"),
    *set_text("Publish", "true"),
    action("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=1, WFMenuItemTitle="Save as draft"),
    *set_text("Publish", "false"),
    action("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=2, UUID=uid()),
]

actions += [
    # Any videos (mov, mp4, m4v: no photo extension has an m)? Ask once how big. No "original": the server takes
    # minutes to convert 4K, and the phone gives up waiting
    action("properties.files", UUID=u_exts, WFInput=attach({"Type": "ExtensionInput"}), WFContentItemPropertyName="File Extension"),
    *set_text("Extensions", text(out_ref(u_exts, "File Extension"))),
    action("conditional", GroupingIdentifier=anyvideo, WFControlFlowMode=0, WFCondition=99, WFConditionalActionString="m",
           WFInput={"Type": "Variable", "Variable": attach(var_ref("Extensions"))}),
    action("choosefrommenu", GroupingIdentifier=sizes, WFControlFlowMode=0, WFMenuPrompt="Video quality",
           WFMenuItems=["1080p", "720p (smaller, for slow internet)"]),
    action("choosefrommenu", GroupingIdentifier=sizes, WFControlFlowMode=1, WFMenuItemTitle="1080p"),
    *set_text("Quality", "1080"),
    action("choosefrommenu", GroupingIdentifier=sizes, WFControlFlowMode=1, WFMenuItemTitle="720p (smaller, for slow internet)"),
    *set_text("Quality", "720"),
    action("choosefrommenu", GroupingIdentifier=sizes, WFControlFlowMode=2, UUID=uid()),
    action("conditional", GroupingIdentifier=anyvideo, WFControlFlowMode=2, UUID=uid()),
    action("repeat.each", GroupingIdentifier=loop, WFControlFlowMode=0, WFInput=attach({"Type": "ExtensionInput"})),
    # iPhone photos are HEIC, which the media server can't decode (no HEVC in sharp's prebuilt
    # libvips). Convert those to JPEG keeping EXIF/GPS; JPEG/PNG pass through untouched.
    # (Checking "is image" doesn't work: Get Images returns a frame for videos.)
    action("setvariable", WFVariableName="File", WFInput=attach(var_ref("Repeat Item"))),
    action("properties.files", UUID=u_imgs, WFInput=attach(var_ref("Repeat Item")),
           WFContentItemPropertyName="File Extension"),
    action("conditional", GroupingIdentifier=branch, WFControlFlowMode=0, WFCondition=99,
           WFConditionalActionString="hei",
           WFInput={"Type": "Variable", "Variable": attach(out_ref(u_imgs, "File Extension"))}),
    action("image.convert", UUID=u_conv, WFInput=attach(var_ref("Repeat Item")),
           WFImageFormat="JPEG", WFImageCompressionQuality=0.9, WFImagePreserveMetadata=True),
    action("setvariable", WFVariableName="File", WFInput=attach(out_ref(u_conv, "Converted Image"))),
    action("conditional", GroupingIdentifier=branch, WFControlFlowMode=2, UUID=uid()),
    # Videos become H.264 on the phone: a fraction of the upload, and the server can store them without converting
    action("conditional", GroupingIdentifier=isvideo, WFControlFlowMode=0, WFCondition=99,
           WFConditionalActionString="m",
           WFInput={"Type": "Variable", "Variable": attach(out_ref(u_imgs, "File Extension"))}),
    action("conditional", GroupingIdentifier=small, WFControlFlowMode=0, WFCondition=99, WFConditionalActionString="720",
           WFInput={"Type": "Variable", "Variable": attach(var_ref("Quality"))}),
    action("encodemedia", UUID=u_video720, WFMedia=attach(var_ref("Repeat Item")), WFMediaSize="1280x720"),
    action("setvariable", WFVariableName="File", WFInput=attach(out_ref(u_video720, "Encoded Media"))),
    action("conditional", GroupingIdentifier=small, WFControlFlowMode=1),
    action("encodemedia", UUID=u_video, WFMedia=attach(var_ref("Repeat Item")), WFMediaSize="1920x1080"),
    action("setvariable", WFVariableName="File", WFInput=attach(out_ref(u_video, "Encoded Media"))),
    action("conditional", GroupingIdentifier=small, WFControlFlowMode=2, UUID=uid()),
    action("conditional", GroupingIdentifier=isvideo, WFControlFlowMode=2, UUID=uid()),
    action("appendvariable", WFVariableName="Files", WFInput=attach(var_ref("File"))),
    action("repeat.each", GroupingIdentifier=loop, WFControlFlowMode=2, UUID=uid()),
    # Its own loop: a file the phone can't convert stops the shortcut, so that must happen before any upload
    action("repeat.each", GroupingIdentifier=uploads, WFControlFlowMode=0, WFInput=attach(var_ref("Files"))),
    action("downloadurl", UUID=u_upload, WFURL=UPLOAD_URL, WFHTTPMethod="POST", Advanced=True, ShowHeaders=True,
           WFHTTPHeaders=auth_header, WFHTTPBodyType="Form",
           WFFormValues=dictionary([{
               "WFItemType": 5,
               "WFKey": text("file"),
               "WFValue": {"Value": attach(var_ref("Repeat Item")), "WFSerializationType": "WFTokenAttachmentParameterState"},
           }])),
    action("appendvariable", WFVariableName="Uploads", WFInput=attach(out_ref(u_upload, "Contents of URL"))),
    action("repeat.each", GroupingIdentifier=uploads, WFControlFlowMode=2, UUID=uid()),
    # Body is a bare JSON array of upload results; title goes in the query string (no JSON escaping)
    action("text.combine", UUID=u_combined, text=attach(var_ref("Uploads")),
           WFTextSeparator="Custom", WFTextCustomSeparator=","),
    action("gettext", UUID=u_body, WFTextActionText=text("[", out_ref(u_combined, "Combined Text"), "]")),
    action("urlencode", UUID=u_enc, WFInput=text(var_ref("Title")), WFEncodeMode="Encode"),
    action("downloadurl", UUID=u_share, WFURL=text(SHARE_URL, "?publish=", var_ref("Publish"), "&date=", out_ref(u_iso, "Formatted Date"),
                                      "&city=", out_ref(u_cityenc, "URL Encoded Text"), "&title=", out_ref(u_enc, "URL Encoded Text")),
           WFHTTPMethod="POST", Advanced=True, ShowHeaders=True, WFHTTPHeaders=auth_header,
           WFHTTPBodyType="File", WFRequestVariable=attach(out_ref(u_body, "Text"))),
    # Server returns {message} on success; anything else (401 text, {error}) is shown raw
    action("getvalueforkey", UUID=u_msg, WFInput=attach(out_ref(u_share, "Contents of URL")),
           WFDictionaryKey="message", WFGetDictionaryValueType="Value"),
    action("conditional", GroupingIdentifier=done, WFControlFlowMode=0, WFCondition=100,
           WFInput={"Type": "Variable", "Variable": attach(out_ref(u_msg, "Dictionary Value"))}),
    action("notification", WFNotificationActionTitle="Feed",
           WFNotificationActionBody=text(out_ref(u_msg, "Dictionary Value"))),
    action("conditional", GroupingIdentifier=done, WFControlFlowMode=1),
    action("notification", WFNotificationActionTitle="Feed: post failed",
           WFNotificationActionBody=text(out_ref(u_share, "Contents of URL"))),
    action("conditional", GroupingIdentifier=done, WFControlFlowMode=2, UUID=uid()),
]

workflow = {
    "WFWorkflowName": NAME,
    "WFWorkflowClientVersion": "2607.0.2",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 463140863, "WFWorkflowIconGlyphNumber": 61459},
    "WFWorkflowTypes": ["ActionExtension"],
    "WFWorkflowInputContentItemClasses": ["WFImageContentItem", "WFPhotoMediaContentItem", "WFAVAssetContentItem"],
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowImportQuestions": [{"ActionIndex": 0, "Category": "Parameter", "ParameterKey": "WFTextActionText", "DefaultValue": "",
                                   "Text": "Paste the key: the top Text block in your old shortcut"}],
    # Started by Siri or from the Home Screen: pick the photos
    "WFWorkflowNoInputBehavior": {"Name": "WFWorkflowNoInputBehaviorAskForInput", "Parameters": {"ItemClass": "WFPhotoMediaContentItem"}},
    "WFWorkflowActions": actions,
}

with open(out, "wb") as f:
    plistlib.dump(workflow, f, fmt=plistlib.FMT_BINARY)
print(f"wrote {out}: {len(actions)} actions")
