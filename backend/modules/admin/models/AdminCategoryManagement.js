import mongoose from 'mongoose';
import { DEFAULT_IMAGE_FALLBACK_40 } from '../../../shared/utils/imageFallback.js';

const adminCategoryManagementSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Category name is required'],
      trim: true,
    },
    image: {
      type: String,
      default: DEFAULT_IMAGE_FALLBACK_40,
    },
    type: {
      type: String,
      trim: true,
      maxlength: [100, 'Category type cannot exceed 100 characters'],
    },
    priority: {
      type: String,
      enum: ['High', 'Normal', 'Low'],
      default: 'Normal',
    },
    status: {
      type: Boolean,
      default: true,
    },
    description: {
      type: String,
      trim: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
adminCategoryManagementSchema.index({ name: 1 });
adminCategoryManagementSchema.index({ status: 1 });
adminCategoryManagementSchema.index({ priority: 1 });
adminCategoryManagementSchema.index({ createdAt: -1 });

// Virtual for serial number (for display purposes)
adminCategoryManagementSchema.virtual('sl').get(function() {
  // This will be calculated in the controller based on query results
  return null;
});

const AdminCategoryManagement = mongoose.model('AdminCategoryManagement', adminCategoryManagementSchema);

export default AdminCategoryManagement;

