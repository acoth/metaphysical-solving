from typing import Any

from django.contrib import admin
from django.db.models import ManyToManyField
from django.forms import ModelMultipleChoiceField
from django.http import HttpRequest
from ordered_model.admin import OrderedModelAdmin
from import_export.admin import ImportExportMixin
from import_export import resources
from puzzles.models import Hunt, Round, Status, Priority, Tag, UploadedFile, Location, Puzzle, SubmittedAnswer, \
    PuzzleWrongAnswer, Config, AccessLog, JitsiRooms, PuzzleFolder, PuzzleTemplate, QueuedAnswer, QueuedHint, UserProfile, UserZulipStatus


class SlugAdmin(OrderedModelAdmin):
	list_display = ('text', 'move_up_down_links')
	prepopulated_fields = {'css_name': ('text',)}
admin.site.register(Status, SlugAdmin)
admin.site.register(Priority, SlugAdmin)

class ItemAdmin(OrderedModelAdmin):
	list_display = ('name', 'id','move_up_down_links')
class RoundInline(admin.TabularInline):
	model = Round
	fields = ('name', 'parent_round', 'description')
	extra = 0
	show_change_link = True

class HuntResource(resources.ModelResource):
	class Meta:
		model = Hunt
class HuntAdmin(ImportExportMixin,OrderedModelAdmin):
	list_display = ('name', 'id', 'is_current', 'move_up_down_links')
	resource_classes = [HuntResource]
	inlines = [RoundInline]
admin.site.register(Hunt, HuntAdmin)

class RoundResource(resources.ModelResource):
	class Meta:
		model = Round

class RoundAdmin(ImportExportMixin,OrderedModelAdmin):
	list_display = ('name', 'id','hunt', 'url','parent_round', 'move_up_down_links')
	resource_classes = [RoundResource]
	def get_queryset(self, request):
		qs = super().get_queryset(request)
		active_hunt = UserProfile.objects.get(user=request.user).active_hunt
		print(active_hunt)
		if active_hunt:
			return qs.filter(hunt=active_hunt)
		else:
			return qs
	def get_changeform_initial_data(self, request):
		initial = super().get_changeform_initial_data(request)
		initial['hunt'] = UserProfile.objects.get(user=request.user).active_hunt.id \
			if UserProfile.objects.get(user=request.user).active_hunt else None
		return initial

	#list_filter = ('hunt',)
	list_select_related = ('hunt', 'parent_round')
	fields = ('hunt', 'name', 'url','parent_round', 'description')
admin.site.register(Round, RoundAdmin)

class TagResource(resources.ModelResource):
	class Meta:
		model = Tag
class TagAdmin(ImportExportMixin,OrderedModelAdmin):
	list_display = ('name','id', 'move_up_down_links')
	resource_classes = [TagResource]
admin.site.register(Tag, TagAdmin)
admin.site.register(Location, ItemAdmin)

class PuzzleResource(resources.ModelResource):
	class Meta:
		model = Puzzle

class PuzzleAdmin(ImportExportMixin,OrderedModelAdmin):
	list_display = ('title', 'id', 'status', 'priority', 'answer', 'move_up_down_links')
	list_filter = ('status', 'priority', 'rounds__hunt', 'rounds')
	list_per_page = 1000
	search_fields = ('title',)
	ordering = ('-status',)
	search_fields = ('title', 'answer')
	filter_horizontal = ('rounds',)
	resource_classes = [PuzzleResource]
	fields = ('title', 'url', 'hunt','status', 'priority', 'tags', 'motp', 'description', 'rounds',
			  'solvers', 'topic_name', 'spreadsheet', 'answer', 'checkAnswerLink', 'template', 'folder')
	def get_queryset(self, request):
		qs = super().get_queryset(request)
		active_hunt = UserProfile.objects.get(user=request.user).active_hunt
		if active_hunt:
			return qs.filter(hunt=active_hunt)
		else:
			return qs
	def formfield_for_manytomany(self, db_field, request, **kwargs):
		if db_field.name == "rounds":
			active_hunt = UserProfile.objects.get(user=request.user).active_hunt
			if active_hunt:
				kwargs["queryset"] = Round.objects.filter(hunt=active_hunt)
			else:
				kwargs["queryset"] = Round.objects.all()
		return super().formfield_for_manytomany(db_field, request, **kwargs)
	def get_changeform_initial_data(self, request):
		initial = super().get_changeform_initial_data(request)
		initial['hunt'] = UserProfile.objects.get(user=request.user).active_hunt.id \
			if UserProfile.objects.get(user=request.user).active_hunt else None
		return initial

	def get_readonly_fields(self,request, obj=None):
		if obj:
			return ['template','folder']
		else:
			return []

admin.site.register(Puzzle, PuzzleAdmin)

class FilteredAdmin(OrderedModelAdmin):
	def get_form(self, request, obj=None, **kwargs):
		form = super().get_form(request, obj, **kwargs)
		active_hunt=UserProfile.objects.get(user=request.user).active_hunt
		if active_hunt:
			form.base_fields['puzzle'].queryset = Puzzle.objects.filter(hunt=active_hunt)
		else:
			form.base_fields['puzzle'].queryset = Puzzle.objects.all()
		return form

admin.site.register(PuzzleWrongAnswer,FilteredAdmin)
class SubmittedAnswerAdmin(admin.ModelAdmin):
	def get_form(self, request, obj=None, **kwargs):
		form = super().get_form(request, obj, **kwargs)
		active_hunt=UserProfile.objects.get(user=request.user).active_hunt
		if active_hunt:
			form.base_fields['puzzle'].queryset = Puzzle.objects.filter(hunt=active_hunt)
		else:
			form.base_fields['puzzle'].queryset = Puzzle.objects.all()
		return form
	list_display = ('puzzle', 'answer', 'user', 'backsolved', 'success', 'timestamp')
	list_filter = ('timestamp', 'backsolved', 'success')
	search_fields = ('answer',)
	ordering = ('-timestamp',)

admin.site.register(SubmittedAnswer, SubmittedAnswerAdmin)

admin.site.register(Config)
class LogAdmin(OrderedModelAdmin):
	list_display = ('user','puzzle','accumulatedMinutes','lastUpdate')
	list_filter = ('user','puzzle')
	readonly_fields = ['lastUpdate']
admin.site.register(AccessLog, LogAdmin)

class JitsiAdmin(OrderedModelAdmin):
	list_display = ('user','puzzle','string_id')
	list_filter = ('user','puzzle','string_id')
admin.site.register(JitsiRooms,JitsiAdmin)
class DriveAdmin(OrderedModelAdmin):
	list_display = ('name','fid')
admin.site.register(PuzzleFolder,DriveAdmin)
admin.site.register(PuzzleTemplate,DriveAdmin)


admin.site.register(UploadedFile,FilteredAdmin)
admin.site.register(QueuedAnswer,FilteredAdmin)
admin.site.register(QueuedHint,FilteredAdmin)

class UserProfileAdmin(admin.ModelAdmin):
	list_display = ('user','id','active_hunt')
admin.site.register(UserProfile,UserProfileAdmin)


class UserZulipStatusAdmin(admin.ModelAdmin):
	list_display = ('user','id','status','zulip_id')
admin.site.register(UserZulipStatus,UserZulipStatusAdmin)
